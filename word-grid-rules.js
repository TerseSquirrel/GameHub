// The rules of Word Grid, used by both the page and the online rooms. Everyone
// finds words in the same grid at once until the time runs out.
//
// Squares are numbered across from the top left. A move is the squares of a
// word, in order. Needs dictionary.js.
globalThis.WordGridRules = (() => {
    'use strict';

    const SIZE = 4;
    const CELLS = SIZE * SIZE;
    const SHORTEST = 3;
    const SECONDS = 180;
    // Counted down before the letters are shown.
    const READY_SECONDS = 3;

    // Letter dice, one to a square. q stands for Qu. Half of all grids made with
    // them have over 80 words.
    const DICE = [
        'aeeiou', 'aeioys', 'aaeest', 'eiourt', 'eatsrl', 'eontds', 'ealnrm', 'iosthw',
        'aehlbt', 'oigndb', 'eadwpj', 'oulrgf', 'aimtsc', 'eonyvk', 'lsnpcz', 'qilrxe',
    ];
    // Grids with vowels outside these are poor, so they are rolled again.
    const FEWEST_VOWELS = 5;
    const MOST_VOWELS = 9;

    const POINTS = [0, 0, 0, 1, 2, 4, 6, 9, 12];

    // ----- The grid -----

    const randomBelow = (limit) => crypto.getRandomValues(new Uint32Array(1))[0] % limit;

    function rollGrid() {
        const dice = [...DICE];
        for (let i = dice.length - 1; i > 0; i--) {
            const j = randomBelow(i + 1);
            [dice[i], dice[j]] = [dice[j], dice[i]];
        }
        const grid = dice.map((die) => die[randomBelow(die.length)])
            .map((letter) => (letter === 'q' ? 'qu' : letter));
        const vowels = grid.filter((letter) => 'aeiou'.includes(letter)).length;
        return vowels < FEWEST_VOWELS || vowels > MOST_VOWELS ? rollGrid() : grid;
    }

    const rowOf = (cell) => Math.floor(cell / SIZE);
    const isBeside = (a, b) => a !== b && Math.abs(rowOf(a) - rowOf(b)) <= 1
        && Math.abs((a % SIZE) - (b % SIZE)) <= 1;

    const isPath = (path) => Array.isArray(path) && path.length > 0 && path.length <= CELLS
        && Array.from(path).every((cell, i) => Number.isInteger(cell) && cell >= 0 && cell < CELLS
            && path.indexOf(cell) === i && (i === 0 || isBeside(path[i - 1], cell)));

    const wordOf = (grid, path) => path.map((cell) => grid[cell]).join('');

    // ----- Rules -----

    function start(starter, count) {
        return {
            count,
            // Seconds until the letters are shown, and then until the end.
            wait: READY_SECONDS,
            left: SECONDS,
            grid: rollGrid(),
            words: Array.from({ length: count }, () => []),
            out: [],
        };
    }

    // Works on views too.
    const canAct = (state, seat) => state.wait === 0 && state.left > 0
        && Number.isInteger(seat) && seat >= 0 && seat < state.count && !state.out.includes(seat);

    function play(state, seat, path) {
        if (!canAct(state, seat) || !isPath(path)) {
            return null;
        }
        const word = wordOf(state.grid, path);
        if (word.length < SHORTEST || state.words[seat].includes(word)
            || !globalThis.Dictionary.has(word)) {
            return null;
        }
        return {
            ...state,
            words: state.words.map((words, i) => (i === seat ? [...words, word] : words)),
        };
    }

    function tick(state) {
        return state.wait > 0 ? { ...state, wait: state.wait - 1 }
            : { ...state, left: Math.max(0, state.left - 1) };
    }

    const pointsFor = (word) => POINTS[Math.min(word.length, POINTS.length - 1)];

    // What each seat's words are worth at the end: [{ word, isShared, points }].
    function tally(words) {
        const finders = new Map();
        words.flat().forEach((word) => finders.set(word, (finders.get(word) || 0) + 1));
        return words.map((list) => list.map((word) => {
            const isShared = finders.get(word) > 1;
            return { word, isShared, points: isShared ? 0 : pointsFor(word) };
        }));
    }

    const totalOf = (list) => list.reduce((sum, { points }) => sum + points, 0);

    function result(state) {
        if (state.left > 0) {
            return null;
        }
        const totals = tally(state.words).map(totalOf);
        const best = Math.max(...totals);
        return {
            winners: totals.flatMap((total, seat) => (
                total === best && best > 0 && !state.out.includes(seat) ? [seat] : [])),
        };
    }

    // Until the end, others only see how many words each player has. The grid is
    // null until it can be used.
    function view(state, seat, isOver) {
        const { grid, words, ...rest } = state;
        return {
            ...rest,
            grid: isOver || state.wait === 0 ? grid : null,
            counts: words.map((list) => list.length),
            words: words.map((list, i) => (isOver || i === seat ? list : null)),
        };
    }

    // Words found by someone who has gone no longer cancel anyone's.
    function drop(state, seat) {
        return {
            ...state,
            out: [...state.out, seat],
            words: state.words.map((words, i) => (i === seat ? [] : words)),
        };
    }

    return {
        seats: { min: 2, max: 6 },
        tickMs: 1000,
        start, play, tick, result, view, drop, canAct,
        SIZE, CELLS, SHORTEST, SECONDS, isBeside, isPath, wordOf, pointsFor, tally, totalOf,
    };
})();
