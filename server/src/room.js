import { DurableObject } from 'cloudflare:workers';
import { games } from './games.js';

const SEATS = 2;
// An unused room is deleted after this long.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const LONGEST_MESSAGE = 1000;
// More messages than this from one player within the time closes the connection.
const FLOOD_COUNT = 30;
const FLOOD_MS = 10 * 1000;

// Reasons for closing a connection. online.js has the same list.
const CLOSE = {
    bad: 4000,
    replaced: 4001,
    full: 4003,
    missing: 4004,
    left: 4005,
};

// One room for one game between two players. It holds the only full copy of the
// game, checks every move, and sends each player just what they may see.
//
// Players send { type: 'join', game, key }, then 'move', 'rematch' or 'leave'.
// They get { type: 'joined', key } once, and { type: 'state', ... } after every
// change. The key proves who they are when they reconnect.
export class Room extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.recent = new WeakMap();
        // Answered without waking the room.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    // Returns false if this code is already in use.
    async create(game) {
        if (await this.ctx.storage.get('room')) {
            return false;
        }
        await this.save({
            game,
            keys: [],
            starter: crypto.getRandomValues(new Uint8Array(1))[0] % SEATS,
            round: 1,
            state: null,
            wins: Array(SEATS).fill(0),
            draws: 0,
            rematch: Array(SEATS).fill(false),
        });
        await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
        return true;
    }

    save(room) {
        room.updated = Date.now();
        return this.ctx.storage.put('room', room);
    }

    // ----- Connections -----

    async fetch() {
        const [client, server] = Object.values(new WebSocketPair());
        if (await this.ctx.storage.get('room')) {
            this.ctx.acceptWebSocket(server);
        } else {
            // A refused connection can't tell the page why, so accept it first.
            server.accept();
            server.close(CLOSE.missing, 'missing');
        }
        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(socket, text) {
        const message = this.isFlooding(socket) ? null : parse(text);
        if (!message) {
            socket.close(CLOSE.bad, 'bad message');
            return;
        }
        const room = await this.ctx.storage.get('room');
        if (!room) {
            socket.close(CLOSE.missing, 'missing');
            return;
        }
        const seat = seatOf(socket);
        if (seat === null) {
            if (message.type === 'join') {
                await this.join(room, socket, message);
            }
        } else if (message.type === 'move') {
            await this.move(room, seat, message.move);
        } else if (message.type === 'rematch') {
            await this.askRematch(room, seat);
        } else if (message.type === 'leave') {
            await this.end(CLOSE.left, 'left');
        }
    }

    async webSocketClose(socket) {
        const room = await this.ctx.storage.get('room');
        if (room && seatOf(socket) !== null) {
            this.sendState(room, socket);
        }
    }

    async webSocketError(socket) {
        await this.webSocketClose(socket);
    }

    isFlooding(socket) {
        const now = Date.now();
        const times = (this.recent.get(socket) || []).filter((time) => now - time < FLOOD_MS);
        times.push(now);
        this.recent.set(socket, times);
        return times.length > FLOOD_COUNT;
    }

    // ----- Playing -----

    async join(room, socket, { game, key }) {
        if (game !== room.game) {
            socket.close(CLOSE.missing, 'missing');
            return;
        }
        let seat = typeof key === 'string' ? room.keys.indexOf(key) : -1;
        if (seat < 0) {
            if (room.keys.length === SEATS) {
                socket.close(CLOSE.full, 'full');
                return;
            }
            seat = room.keys.push(crypto.randomUUID()) - 1;
            if (room.keys.length === SEATS) {
                room.state = games[room.game].start(room.starter);
            }
            await this.save(room);
        }
        // Only the newest page a player opens stays connected.
        for (const other of this.ctx.getWebSockets()) {
            if (seatOf(other) === seat) {
                other.serializeAttachment(null);
                other.close(CLOSE.replaced, 'replaced');
            }
        }
        socket.serializeAttachment({ seat });
        send(socket, { type: 'joined', key: room.keys[seat] });
        this.sendState(room);
    }

    async move(room, seat, move) {
        const rules = games[room.game];
        const next = room.state && rules.play(room.state, seat, move);
        if (next) {
            room.state = next;
            const result = rules.result(next);
            if (result && result.winner === null) {
                room.draws++;
            } else if (result) {
                room.wins[result.winner]++;
            }
            await this.save(room);
        }
        // Sent even if the move was refused, so the page shows the real game.
        this.sendState(room);
    }

    // The next round starts once everyone has asked for it.
    async askRematch(room, seat) {
        const rules = games[room.game];
        if (!room.state || !rules.result(room.state) || room.rematch[seat]) {
            return;
        }
        room.rematch[seat] = true;
        if (room.rematch.every(Boolean)) {
            room.rematch.fill(false);
            room.round++;
            room.starter = (room.starter + 1) % SEATS;
            room.state = rules.start(room.starter);
        }
        await this.save(room);
        this.sendState(room);
    }

    // leaving is a connection that is closing but may still be listed.
    sendState(room, leaving = null) {
        const rules = games[room.game];
        const sockets = this.ctx.getWebSockets()
            .filter((socket) => socket !== leaving && seatOf(socket) !== null);
        const here = Array.from({ length: SEATS },
            (_, seat) => sockets.some((socket) => seatOf(socket) === seat));
        for (const socket of sockets) {
            const seat = seatOf(socket);
            send(socket, {
                type: 'state',
                seat,
                here,
                round: room.round,
                wins: room.wins,
                draws: room.draws,
                rematch: room.rematch,
                view: room.state && rules.view(room.state, seat),
                result: room.state && rules.result(room.state),
            });
        }
    }

    // ----- Ending -----

    async end(code, reason) {
        for (const socket of this.ctx.getWebSockets()) {
            socket.close(code, reason);
        }
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }

    async alarm() {
        const room = await this.ctx.storage.get('room');
        const end = room ? room.updated + KEEP_MS : 0;
        if (end > Date.now()) {
            await this.ctx.storage.setAlarm(end);
        } else {
            await this.end(CLOSE.missing, 'missing');
        }
    }
}

function seatOf(socket) {
    return socket.deserializeAttachment()?.seat ?? null;
}

function parse(text) {
    if (typeof text !== 'string' || text.length > LONGEST_MESSAGE) {
        return null;
    }
    try {
        const message = JSON.parse(text);
        return message && typeof message === 'object' ? message : null;
    } catch {
        return null;
    }
}

// The other end may have gone without the room hearing yet.
function send(socket, message) {
    try {
        socket.send(JSON.stringify(message));
    } catch {
        // They get the state again when they reconnect.
    }
}
