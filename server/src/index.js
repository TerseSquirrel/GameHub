// Online rooms for the two player and multiplayer games.
//
//   POST /rooms?game=<name>     makes a room and returns { code }
//   GET  /rooms/<code>/socket?game=<name>
//                               opens a WebSocket to a room
import { games } from './games.js';

export { PartyRoom } from './party-room.js';
export { Room } from './room.js';

// No vowels, so codes don't spell words, and nothing that looks like a number.
const LETTERS = 'BCDFGHJKMNPQRTVWXYZ';
const CODE_LENGTH = 5;
const CODE_TRIES = 5;

function makeCode() {
    const numbers = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
    return Array.from(numbers, (number) => LETTERS[number % LETTERS.length]).join('');
}

function isAllowed(origin, env) {
    return origin === `https://${env.SITE_HOST}` || origin === `http://${env.SITE_HOST}`
        || /^http:\/\/localhost(:\d+)?$/.test(origin);
}

// Multiplayer games say how many seats they have.
function roomsFor(game, env) {
    return games[game].seats ? env.PARTIES : env.ROOMS;
}

async function createRoom(game, env) {
    for (let i = 0; i < CODE_TRIES; i++) {
        const code = makeCode();
        if (await roomsFor(game, env).getByName(code).create(game)) {
            return code;
        }
    }
    return null;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';
        if (!isAllowed(origin, env)) {
            return new Response('Not allowed', { status: 403 });
        }
        const headers = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };

        const visitor = request.headers.get('CF-Connecting-IP') || 'local';
        const { success } = await env.LIMITER.limit({ key: visitor });
        if (!success) {
            return new Response('Too many tries', { status: 429, headers });
        }

        const game = url.searchParams.get('game');
        if (!Object.hasOwn(games, game)) {
            return new Response('Unknown game', { status: 400, headers });
        }

        if (request.method === 'POST' && url.pathname === '/rooms') {
            const code = await createRoom(game, env);
            return code ? Response.json({ code }, { headers })
                : new Response('No room free', { status: 503, headers });
        }

        const [, code] = url.pathname.match(/^\/rooms\/([A-Z]+)\/socket$/) || [];
        if (code?.length === CODE_LENGTH && request.headers.get('Upgrade') === 'websocket') {
            return roomsFor(game, env).getByName(code).fetch(request);
        }
        return new Response('Not found', { status: 404, headers });
    },
};
