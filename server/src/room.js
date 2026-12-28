import { games } from './games.js';
import {
    BaseRoom, CLOSE, attempt, keyOf, send,
} from './base-room.js';

const SEATS = 2;

// One room for one game between two players. It holds the only full copy of the
// game, checks every move, and sends each player just what they may see.
//
// Players send { type: 'join', game, key, options }, then 'move', 'resign',
// 'rematch' or 'leave'. The first to join chooses the options. They get { type: 'joined', key } once, and { type: 'state', ... }
// after every change. The key proves who they are when they reconnect.
export class Room extends BaseRoom {
    newRoom(game) {
        return {
            game,
            keys: [],
            options: null,
            starter: crypto.getRandomValues(new Uint8Array(1))[0] % SEATS,
            round: 1,
            state: null,
            resigned: null,
            wins: Array(SEATS).fill(0),
            draws: 0,
            rematch: Array(SEATS).fill(false),
        };
    }

    async receive(room, socket, message) {
        const seat = room.keys.indexOf(keyOf(socket));
        if (seat < 0) {
            if (message.type === 'join') {
                await this.join(room, socket, message);
            }
        } else if (message.type === 'move') {
            await this.move(room, seat, message.move);
        } else if (message.type === 'resign') {
            await this.resign(room, seat);
        } else if (message.type === 'rematch') {
            await this.askRematch(room, seat);
        } else if (message.type === 'leave') {
            await this.end(CLOSE.left, 'left');
        }
    }

    playerLeft(room, socket) {
        if (keyOf(socket) !== null) {
            this.sendState(room, socket);
        }
    }

    // ----- Playing -----

    async join(room, socket, { key, options }) {
        let seat = room.keys.indexOf(key);
        if (seat < 0) {
            if (room.keys.length === SEATS) {
                socket.close(CLOSE.full, 'full');
                return;
            }
            if (!room.keys.length) {
                room.options = options ?? null;
            }
            seat = room.keys.push(crypto.randomUUID()) - 1;
            if (room.keys.length === SEATS) {
                room.state = games[room.game].start(room.starter, room.options);
            }
            await this.save();
        }
        this.claim(socket, room.keys[seat]);
        this.sendState(room);
    }

    async move(room, seat, move) {
        const next = room.state && !resultOf(room)
            && attempt(() => games[room.game].play(room.state, seat, move));
        if (next) {
            room.state = next;
            countResult(room);
            await this.save();
        }
        // Sent even if the move was refused, so the page shows the real game.
        this.sendState(room);
    }

    async resign(room, seat) {
        if (room.state && !resultOf(room)) {
            room.resigned = seat;
            countResult(room);
            await this.save();
        }
        this.sendState(room);
    }

    // The next round starts once everyone has asked for it.
    async askRematch(room, seat) {
        if (!room.state || !resultOf(room) || room.rematch[seat]) {
            return;
        }
        room.rematch[seat] = true;
        if (room.rematch.every(Boolean)) {
            room.rematch.fill(false);
            room.round++;
            room.starter = (room.starter + 1) % SEATS;
            room.state = games[room.game].start(room.starter, room.options);
            room.resigned = null;
        }
        await this.save();
        this.sendState(room);
    }

    sendState(room, leaving = null) {
        const rules = games[room.game];
        const result = room.state && resultOf(room);
        const sockets = this.playerSockets(leaving);
        const here = room.keys.map((key) => sockets.some((socket) => keyOf(socket) === key));
        for (const socket of sockets) {
            const seat = room.keys.indexOf(keyOf(socket));
            send(socket, {
                type: 'state',
                seat,
                here,
                round: room.round,
                wins: room.wins,
                draws: room.draws,
                rematch: room.rematch,
                view: room.state && rules.view(room.state, seat, Boolean(result)),
                result,
            });
        }
    }
}

function resultOf(room) {
    // Rooms from before there was resigning don't have it.
    return (room.resigned ?? null) === null ? games[room.game].result(room.state)
        : { winner: 1 - room.resigned, reason: 'By resignation.' };
}

// Adds the round to the score, if it is over.
function countResult(room) {
    const result = resultOf(room);
    if (result && result.winner === null) {
        room.draws++;
    } else if (result) {
        room.wins[result.winner] += result.points ?? 1;
    }
}
