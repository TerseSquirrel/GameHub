import { DurableObject } from 'cloudflare:workers';

// An unused room is deleted after this long.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const LONGEST_MESSAGE = 1000;
// More messages than this from one player within the time closes the connection.
const FLOOD_COUNT = 80;
const FLOOD_MS = 10 * 1000;

// Reasons for closing a connection. online.js has the same list.
export const CLOSE = {
    bad: 4000,
    replaced: 4001,
    full: 4003,
    missing: 4004,
    left: 4005,
};

// What every room does: hold a game, keep it through restarts, look after the
// connections, and delete itself when it is no longer used.
//
// A room type adds:
//   newRoom(game)                    the first room data, which must have game
//   receive(room, socket, message)   acts on a message
//   playerLeft(room, socket)         a connection has closed
export class BaseRoom extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.recent = new WeakMap();
        // Answered without waking the room.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
        ctx.blockConcurrencyWhile(async () => {
            this.room = await ctx.storage.get('room');
        });
    }

    // Returns false if this code is already in use.
    async create(game) {
        if (this.room) {
            return false;
        }
        this.room = this.newRoom(game);
        await this.save();
        await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
        return true;
    }

    save() {
        this.room.updated = Date.now();
        return this.ctx.storage.put('room', this.room);
    }

    // ----- Connections -----

    async fetch() {
        const [client, server] = Object.values(new WebSocketPair());
        if (this.room) {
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
        } else if (!this.room || (message.type === 'join' && message.game !== this.room.game)) {
            socket.close(CLOSE.missing, 'missing');
        } else {
            await this.receive(this.room, socket, message);
        }
    }

    async webSocketClose(socket) {
        if (this.room) {
            await this.playerLeft(this.room, socket);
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

    // Ties a connection to a player. Only the newest page they open stays.
    claim(socket, key) {
        for (const other of this.ctx.getWebSockets()) {
            if (other !== socket && keyOf(other) === key) {
                other.serializeAttachment(null);
                other.close(CLOSE.replaced, 'replaced');
            }
        }
        socket.serializeAttachment({ key });
        send(socket, { type: 'joined', key });
    }

    // The connections of players. leaving is one that is closing but may still
    // be listed.
    playerSockets(leaving = null) {
        return this.ctx.getWebSockets()
            .filter((socket) => socket !== leaving && keyOf(socket) !== null);
    }

    // ----- Ending -----

    async end(code, reason) {
        this.room = undefined;
        for (const socket of this.ctx.getWebSockets()) {
            socket.close(code, reason);
        }
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }

    async alarm() {
        const end = this.room ? this.room.updated + KEEP_MS : 0;
        if (end > Date.now()) {
            await this.ctx.storage.setAlarm(end);
        } else {
            await this.end(CLOSE.missing, 'missing');
        }
    }
}

export function keyOf(socket) {
    return socket.deserializeAttachment()?.key ?? null;
}

// The other end may have gone without the room hearing yet.
export function send(socket, message) {
    try {
        socket.send(JSON.stringify(message));
    } catch {
        // They get the state again when they reconnect.
    }
}

// Runs rules on what a page sent, which could be anything at all.
export function attempt(action) {
    try {
        return action();
    } catch {
        return null;
    }
}

function parse(text) {
    if (typeof text !== 'string' || text.length > LONGEST_MESSAGE) {
        return null;
    }
    const message = attempt(() => JSON.parse(text));
    return message && typeof message === 'object' ? message : null;
}
