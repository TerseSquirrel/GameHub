import { games } from './games.js';
import {
    BaseRoom, CLOSE, attempt, keyOf, send,
} from './base-room.js';

// How long someone must be away before the others can remove them.
const AWAY_MS = 20 * 1000;
const LONGEST_NAME = 12;

// One room for a game with more than two players. People join with a name and
// wait until the host starts a round. Anyone who joins during a round plays from
// the next one. The host is the first player who is connected.
//
// Players send { type: 'join', game, key, name }, then 'start' (the host, with
// options), 'move', 'remove' (with a seat that is away) or 'leave'. They get
// { type: 'joined', key } once, and { type: 'state', ... } after every change.
// Games that run by themselves send { type: 'tick', view } in between.
export class PartyRoom extends BaseRoom {
    newRoom(game) {
        return {
            game,
            // Each is { key, name, wins, left, awaySince }. The first ones, up to
            // seats, are in the round, and their place here is their seat.
            players: [],
            seats: 0,
            round: 0,
            starterKey: null,
            state: null,
            // Set if a round ends because everyone else left it.
            stopped: null,
        };
    }

    async receive(room, socket, message) {
        const key = keyOf(socket);
        const seat = key === null ? -1 : room.players.findIndex((player) => player.key === key);
        if (seat < 0) {
            if (message.type === 'join') {
                await this.join(room, socket, message);
            }
        } else if (message.type === 'move') {
            await this.move(room, seat, message.move);
        } else if (message.type === 'start') {
            await this.start(room, seat, message.options);
        } else if (message.type === 'remove') {
            await this.remove(room, message.seat);
        } else if (message.type === 'leave') {
            socket.serializeAttachment(null);
            socket.close(CLOSE.left, 'left');
            await this.drop(room, seat);
        }
    }

    async playerLeft(room, socket) {
        const player = room.players.find(({ key }) => key === keyOf(socket));
        if (player) {
            // Their other page may have taken over already.
            if (!this.isHere(player, socket)) {
                player.awaySince = Date.now();
                await this.saveQuietly(room);
            }
            this.sendState(room, socket);
        }
        if (!this.playerSockets(socket).length) {
            this.stopClock();
        }
    }

    isHere(player, leaving = null) {
        return this.playerSockets(leaving).some((socket) => keyOf(socket) === player.key);
    }

    // A game that runs by itself is only saved between rounds. Saving every step
    // would use up the day's writes, and a round is short enough to play again.
    async saveQuietly(room) {
        if (!games[room.game].tickMs || !isPlaying(room)) {
            await this.save();
        }
    }

    // ----- Players -----

    async join(room, socket, { key, name }) {
        let player = room.players.find((other) => other.key === key && !other.left);
        if (!player) {
            const here = room.players.filter(({ left }) => !left);
            if (here.length >= games[room.game].seats.max) {
                socket.close(CLOSE.full, 'full');
                return;
            }
            player = {
                key: crypto.randomUUID(), name: cleanName(name, here), wins: 0, left: false, awaySince: 0,
            };
            room.players.push(player);
        }
        player.awaySince = 0;
        await this.saveQuietly(room);
        this.claim(socket, player.key);
        this.startClock(room);
        this.sendState(room);
    }

    async remove(room, seat) {
        const player = room.players[seat];
        if (player && !player.left && !this.isHere(player)
            && Date.now() - player.awaySince >= AWAY_MS) {
            await this.drop(room, seat);
        }
    }

    // Takes a player out for good, whether or not a round is going.
    async drop(room, seat) {
        const player = room.players[seat];
        const wasPlaying = isPlaying(room) && seat < room.seats;
        // The seats of a finished round are still being shown.
        if (seat < room.seats) {
            player.left = true;
        } else {
            room.players.splice(seat, 1);
        }
        if (room.players.every(({ left }) => left)) {
            this.stopClock();
            await this.end(CLOSE.left, 'left');
            return;
        }
        if (wasPlaying) {
            const staying = room.players.slice(0, room.seats).filter(({ left }) => !left);
            if (staying.length > 1) {
                room.state = games[room.game].drop(room.state, seat);
            } else {
                room.stopped = {
                    winners: staying.map((other) => room.players.indexOf(other)),
                    reason: 'Everyone else left.',
                };
            }
            this.countResult(room);
        }
        await this.saveQuietly(room);
        this.sendState(room);
    }

    // ----- Playing -----

    async start(room, seat, options) {
        const rules = games[room.game];
        const players = room.players.filter(({ left }) => !left);
        if (seat !== this.hostOf(room) || isPlaying(room) || players.length < rules.seats.min) {
            return;
        }
        // Starting goes round the table, even if people have come or gone.
        const last = players.findIndex(({ key }) => key === room.starterKey);
        const starter = room.starterKey === null
            ? crypto.getRandomValues(new Uint8Array(1))[0] % players.length
            : (last + 1) % players.length;
        const state = attempt(() => rules.start(starter, players.length, options));
        if (!state) {
            return;
        }
        Object.assign(room, {
            players,
            state,
            seats: players.length,
            starterKey: players[starter].key,
            stopped: null,
            options,
        });
        room.round++;
        await this.save();
        this.startClock(room);
        this.sendState(room);
    }

    async move(room, seat, move) {
        const rules = games[room.game];
        const next = isPlaying(room) && seat < room.seats
            && attempt(() => rules.play(room.state, seat, move));
        if (next) {
            room.state = next;
            this.countResult(room);
            await this.saveQuietly(room);
        }
        // The next tick shows it soon enough.
        if (!rules.tickMs || !isPlaying(room)) {
            this.sendState(room);
        }
    }

    // Adds the round to the scores, if it is over.
    countResult(room) {
        const result = resultOf(room);
        if (result) {
            this.stopClock();
            result.winners.forEach((seat) => {
                room.players[seat].wins++;
            });
        }
    }

    hostOf(room, leaving = null) {
        const canHost = (player) => !player.left && this.isHere(player, leaving);
        const here = room.players.findIndex(canHost);
        return here >= 0 ? here : room.players.findIndex(({ left }) => !left);
    }

    // ----- Games that run by themselves -----

    startClock(room) {
        const { tickMs } = games[room.game];
        if (!tickMs || this.clock || !isPlaying(room)) {
            return;
        }
        this.clock = setInterval(() => this.tick(), tickMs);
    }

    stopClock() {
        clearInterval(this.clock);
        this.clock = null;
    }

    async tick() {
        const { room } = this;
        if (!room || !isPlaying(room)) {
            this.stopClock();
            return;
        }
        const rules = games[room.game];
        room.state = rules.tick(room.state);
        this.countResult(room);
        if (!isPlaying(room)) {
            await this.save();
            this.sendState(room);
            return;
        }
        for (const socket of this.playerSockets()) {
            const seat = room.players.findIndex(({ key }) => key === keyOf(socket));
            if (seat < room.seats) {
                send(socket, { type: 'tick', view: rules.view(room.state, seat, false) });
            }
        }
    }

    // ----- Sending -----

    sendState(room, leaving = null) {
        const rules = games[room.game];
        const result = room.state && resultOf(room);
        const players = room.players.map((player) => ({
            name: player.name,
            wins: player.wins,
            left: player.left,
            here: this.isHere(player, leaving),
        }));
        const host = this.hostOf(room, leaving);
        for (const socket of this.playerSockets(leaving)) {
            const seat = room.players.findIndex(({ key }) => key === keyOf(socket));
            const isIn = room.state && seat < room.seats;
            send(socket, {
                type: 'state',
                seat,
                host,
                players,
                seats: room.seats,
                round: room.round,
                isPlaying: isPlaying(room),
                view: isIn ? rules.view(room.state, seat, Boolean(result)) : null,
                result: isIn ? result : null,
            });
        }
    }
}

function resultOf(room) {
    return room.stopped || games[room.game].result(room.state);
}

function isPlaying(room) {
    return Boolean(room.state) && !resultOf(room);
}

// Names are shown to other people, so keep them short and all different.
function cleanName(name, others) {
    const text = String(name ?? '').replace(/[\p{C}\s]+/gu, ' ').trim();
    const short = [...text].slice(0, LONGEST_NAME).join('').trim() || 'Player';
    let unique = short;
    for (let i = 2; others.some((other) => other.name === unique); i++) {
        unique = `${short} ${i}`;
    }
    return unique;
}
