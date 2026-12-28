// The rules of Path Tiles, shared by the page and the online rooms.
globalThis.PathTilesRules = (() => {
    'use strict';

    const SIZE = 6;
    const SQUARES = SIZE * SIZE;
    const HAND = 3;
    // Paths meet a tile's edge at eight points: two on each side, numbered
    // clockwise from the left of the top.
    const POINTS = 8;
    const TURNS = 4;
    const PER_SIDE = POINTS / TURNS;
    // The way out of each side: top, right, bottom and left.
    const STEPS = [[-1, 0], [0, 1], [1, 0], [0, -1]];
    // The point that each one touches on the next tile.
    const FACING = [5, 4, 7, 6, 1, 0, 3, 2];

    // ----- Tiles -----

    // Every way to join up some points in pairs.
    function pairUp(points) {
        if (!points.length) {
            return [[]];
        }
        const [first, ...rest] = points;
        return rest.flatMap((second) => pairUp(rest.filter((point) => point !== second))
            .map((pairs) => [[first, second], ...pairs]));
    }

    // Where each point leads, after some quarter turns clockwise.
    function linksOf(pairs, turn) {
        const links = Array(POINTS);
        pairs.forEach(([a, b]) => {
            const from = (a + turn * PER_SIDE) % POINTS;
            const to = (b + turn * PER_SIDE) % POINTS;
            links[from] = to;
            links[to] = from;
        });
        return links;
    }

    // A tile is its place in this list, which has its links for each turn. Tiles
    // that only differ by turning are the same.
    const TILES = [];
    const known = new Set();
    for (const pairs of pairUp([0, 1, 2, 3, 4, 5, 6, 7])) {
        const turns = Array.from({ length: TURNS }, (_, turn) => linksOf(pairs, turn));
        if (!known.has(turns[0].join())) {
            TILES.push(turns);
            turns.forEach((links) => known.add(links.join()));
        }
    }

    // ----- Chance -----

    const randomBelow = (limit) => crypto.getRandomValues(new Uint32Array(1))[0] % limit;

    function shuffle(list) {
        const shuffled = [...list];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = randomBelow(i + 1);
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    // ----- Following paths -----

    // The square on the other side of a point, or -1 off the board.
    function neighbor(square, point) {
        const [down, right] = STEPS[Math.floor(point / PER_SIDE)];
        const row = Math.floor(square / SIZE) + down;
        const col = (square % SIZE) + right;
        return row < 0 || row >= SIZE || col < 0 || col >= SIZE ? -1 : row * SIZE + col;
    }

    // The points around the outside of the board, clockwise.
    function edgePoints() {
        const last = SIZE - 1;
        const along = Array.from({ length: SIZE }, (_, i) => i);
        const sides = [
            along.map((i) => i),
            along.map((i) => i * SIZE + last),
            along.map((i) => last * SIZE + last - i),
            along.map((i) => (last - i) * SIZE),
        ];
        return sides.flatMap((squares, side) => squares.flatMap((square) => (
            [0, 1].map((i) => ({ square, point: side * PER_SIDE + i })))));
    }

    // Starting places are spread round the edge, but not quite evenly.
    function pickStarts(count) {
        const points = edgePoints();
        const gap = points.length / count;
        const first = randomBelow(points.length);
        return shuffle(Array.from({ length: count }, (_, i) => (
            points[(first + Math.floor(i * gap) + randomBelow(3)) % points.length])));
    }

    const replace = (list, index, value) => list.map((old, i) => (i === index ? value : old));
    const isIn = ({ lost }, seat) => lost[seat] === null;
    const seatsIn = (state) => state.lost.map((_, seat) => seat).filter((seat) => isIn(state, seat));

    // What a tile does in front of a player's marker: the new board, markers,
    // distances and who is out. It works on views too.
    function follow(state, seat, tile, turn) {
        const { square } = state.markers[seat];
        const board = replace(state.board, square, [tile, turn]);
        const markers = [...state.markers];
        const travel = [...state.travel];
        const lost = [...state.lost];
        const movers = seatsIn(state).filter((other) => markers[other].square === square);
        for (const mover of movers) {
            const rivals = movers.filter((other) => other !== mover)
                .map((other) => state.markers[other].point);
            const walk = walkFrom(board, state.markers[mover], square, rivals);
            travel[mover] += walk.steps;
            markers[mover] = walk.how ? null : walk.marker;
            if (walk.how) {
                lost[mover] = { move: state.moves + 1, how: walk.how };
            }
        }
        return { board, markers, travel, lost };
    }

    // Follows a path to its end. Someone at one of the rivals' points in the new
    // square is coming the other way along it, so they meet in the middle.
    function walkFrom(board, start, fresh, rivals) {
        let { square, point } = start;
        for (let steps = 1; ; steps++) {
            const [tile, turn] = board[square];
            const exit = TILES[tile][turn][point];
            if (square === fresh && rivals.includes(exit)) {
                return { steps: steps / 2, how: 'crash' };
            }
            square = neighbor(square, exit);
            if (square < 0) {
                return { steps, how: 'edge' };
            }
            point = FACING[exit];
            if (!board[square]) {
                return { steps, how: null, marker: { square, point } };
            }
        }
    }

    const staysIn = (state, seat, tile, turn) => follow(state, seat, tile, turn).lost[seat] === null;

    // Whether any of a player's tiles would keep them in.
    const canStayIn = (state, seat, hand) => hand.some(
        (tile) => TILES[tile].some((_, turn) => staysIn(state, seat, tile, turn)));

    // A tile that puts you out is only allowed if they all do.
    const isAllowed = (state, seat, hand, tile, turn) => (
        staysIn(state, seat, tile, turn) || !canStayIn(state, seat, hand));

    // ----- Playing -----

    // state has:
    //   board        each square's [tile, turn], or null
    //   hands, pile  tiles
    //   starts       where each marker started, { square, point }
    //   markers      the square each one goes into next, and the point where it
    //                does, or null once it is out
    //   travel       how many tiles each has crossed, which can end in a half
    //   lost         null, or { move, how }: 'edge', 'crash' or 'left'
    //   turn, moves  who plays, and how many tiles have been played
    //   latest       the last tile played, { seat, square }, or null
    function start(starter, count) {
        const tiles = shuffle(TILES.map((_, tile) => tile));
        const starts = pickStarts(count);
        return {
            count,
            board: Array(SQUARES).fill(null),
            hands: Array.from({ length: count }, () => tiles.splice(0, HAND)),
            pile: tiles,
            starts,
            markers: starts,
            travel: Array(count).fill(0),
            lost: Array(count).fill(null),
            turn: starter,
            moves: 0,
            latest: null,
        };
    }

    // The tiles of anyone who is out go back in the pile, and the others draw in
    // turn until they have enough.
    function refill(state) {
        const returned = state.hands.flatMap((hand, seat) => (isIn(state, seat) ? [] : hand));
        const pile = returned.length ? shuffle([...state.pile, ...returned]) : [...state.pile];
        const hands = state.hands.map((hand, seat) => (isIn(state, seat) ? [...hand] : []));
        for (let size = 1; size <= HAND; size++) {
            for (let i = 0; i < state.count; i++) {
                const seat = (state.turn + i) % state.count;
                if (isIn(state, seat) && hands[seat].length < size && pile.length) {
                    hands[seat].push(pile.pop());
                }
            }
        }
        return { ...state, pile, hands };
    }

    // Goes to the next player who is still in and has a tile.
    function advance(state) {
        for (let i = 1; i <= state.count; i++) {
            const seat = (state.turn + i) % state.count;
            if (isIn(state, seat) && state.hands[seat].length) {
                return { ...state, turn: seat };
            }
        }
        return state;
    }

    // A move is { tile, turn }. The tile goes in front of the player's marker.
    function play(state, seat, move) {
        const { tile, turn } = move ?? {};
        if (result(state) || seat !== state.turn || !Number.isInteger(tile)
            || !Number.isInteger(turn) || turn < 0 || turn >= TURNS
            || !state.hands[seat].includes(tile)
            || !isAllowed(state, seat, state.hands[seat], tile, turn)) {
            return null;
        }
        return advance(refill({
            ...state,
            ...follow(state, seat, tile, turn),
            hands: replace(state.hands, seat, state.hands[seat].filter((other) => other !== tile)),
            moves: state.moves + 1,
            latest: { seat, square: state.markers[seat].square },
        }));
    }

    function result(state) {
        const left = seatsIn(state);
        if (left.length === 1) {
            return { winners: left, reason: 'The last one left.' };
        }
        if (!left.length) {
            const together = state.lost.map((_, seat) => seat).filter(
                (seat) => state.lost[seat].how !== 'left' && state.lost[seat].move === state.moves);
            return { winners: together, reason: 'The last ones went out together.' };
        }
        return left.some((seat) => state.hands[seat].length) ? null
            : { winners: left, reason: 'Every tile is down.' };
    }

    // ----- For the rooms -----

    const view = (state, seat, isOver) => ({
        ...state,
        hands: state.hands.map((hand, i) => (isOver || i === seat ? hand : null)),
        pile: state.pile.length,
    });

    function drop(state, seat) {
        if (!isIn(state, seat)) {
            return { ...state, lost: replace(state.lost, seat, { ...state.lost[seat], how: 'left' }) };
        }
        const next = refill({
            ...state,
            markers: replace(state.markers, seat, null),
            lost: replace(state.lost, seat, { move: state.moves, how: 'left' }),
        });
        return state.turn === seat ? advance(next) : next;
    }

    return {
        SIZE,
        TILES,
        FACING,
        seats: { min: 2, max: 6 },
        start,
        play,
        result,
        view,
        canAct: (state, seat) => state.turn === seat && isIn(state, seat),
        drop,
        follow,
        neighbor,
        isAllowed,
    };
})();
