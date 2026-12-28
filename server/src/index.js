// Online rooms for the two player games.
//
//   POST /rooms?game=<name>     makes a room and returns { code }
//   GET  /rooms/<code>/socket   opens a WebSocket to a room
import { games } from './games.js';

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

async function createRoom(game, env) {
    for (let i = 0; i < CODE_TRIES; i++) {
        const code = makeCode();
        if (await env.ROOMS.getByName(code).create(game)) {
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

        if (request.method === 'POST' && url.pathname === '/rooms') {
            const game = url.searchParams.get('game');
            if (!Object.hasOwn(games, game)) {
                return new Response('Unknown game', { status: 400, headers });
            }
            const code = await createRoom(game, env);
            return code ? Response.json({ code }, { headers })
                : new Response('No room free', { status: 503, headers });
        }

        const [, code] = url.pathname.match(/^\/rooms\/([A-Z]+)\/socket$/) || [];
        if (code?.length === CODE_LENGTH && request.headers.get('Upgrade') === 'websocket') {
            return env.ROOMS.getByName(code).fetch(request);
        }
        return new Response('Not found', { status: 404, headers });
    },
};
