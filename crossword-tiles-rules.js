// The rules of Crossword Tiles, used by the page, its computer player and the
// online rooms. Needs dictionary.js.
//
// Squares are numbered across from the top left. The board is a string with a
// character for each: '.' for an empty square, or its letter. A blank tile is a
// capital on the board, for the letter it stands for, and '?' anywhere else.
globalThis.CrosswordTilesRules = (() => {
    'use strict';

    const SIZE = 15;
    const SQUARES = SIZE * SIZE;
    const CENTER = (SQUARES - 1) / 2;
    const EMPTY = '.';
    const BLANK = '?';
    const RACK_SIZE = 7;
    // For using all seven tiles at once.
    const FULL_RACK_BONUS = 40;
    // The game ends when everyone has passed or swapped this many times running.
    const PASSES_TO_END = 2;

    // Each kind of tile: [points, how many]. There are more of the letters that
    // English uses most, and those are worth the least.
    const TILES = {
        a: [1, 9], b: [3, 2], c: [3, 3], d: [2, 4], e: [1, 11], f: [4, 2], g: [3, 3],
        h: [3, 3], i: [1, 8], j: [9, 1], k: [4, 2], l: [2, 5], m: [3, 3], n: [1, 6],
        o: [1, 8], p: [3, 3], q: [9, 1], r: [1, 6], s: [1, 5], t: [1, 6], u: [2, 4],
        v: [5, 2], w: [4, 2], x: [7, 1], y: [3, 3], z: [9, 1], [BLANK]: [0, 3],
    };

    // Squares that multiply a letter or a whole word. Each is given by how far it
    // is from the center each way, and stands for all eight like it.
    const BONUSES = {
        '3w': [[7, 2]],
        '2w': [[5, 0], [4, 3], [7, 6]],
        '3l': [[1, 1], [6, 3]],
        '2l': [[2, 0], [5, 2], [5, 5], [7, 4]],
    };

    const rowOf = (square) => Math.floor(square / SIZE);
    const colOf = (square) => square % SIZE;

    const bonusOf = Array.from({ length: SQUARES }, (_, square) => {
        const middle = (SIZE - 1) / 2;
        const across = Math.abs(colOf(square) - middle);
        const down = Math.abs(rowOf(square) - middle);
        return Object.keys(BONUSES).find((bonus) => BONUSES[bonus].some(([far, near]) => (
            Math.max(across, down) === far && Math.min(across, down) === near))) ?? '';
    });

    // A capital is a blank, which is worth nothing.
    const valueOf = (tile) => (/^[a-z]$/.test(tile) ? TILES[tile][0] : 0);
    const rackValue = (rack) => [...rack].reduce((sum, tile) => sum + valueOf(tile), 0);

    // ----- Tiles -----

    function shuffle(tiles) {
        const list = [...tiles];
        const random = crypto.getRandomValues(new Uint32Array(list.length));
        for (let i = list.length - 1; i > 0; i--) {
            const j = random[i] % (i + 1);
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list.join('');
    }

    // The rack without some of its tiles, or null if they aren't all there.
    function takeFrom(rack, tiles) {
        let left = rack;
        for (const tile of tiles) {
            const at = left.indexOf(tile);
            if (at < 0) {
                return null;
            }
            left = left.slice(0, at) + left.slice(at + 1);
        }
        return left;
    }

    const replaceAt = (list, seat, value) => list.map((old, i) => (i === seat ? value : old));

    // ----- Checking a play -----

    // The squares of the word through a square, on a board with the tiles laid.
    function squaresThrough(board, square, step) {
        const isJoined = (from, to) => to >= 0 && to < SQUARES && board[to] !== EMPTY
            && (step === SIZE || rowOf(from) === rowOf(to));
        let first = square;
        while (isJoined(first, first - step)) {
            first -= step;
        }
        const squares = [first];
        while (isJoined(squares.at(-1), squares.at(-1) + step)) {
            squares.push(squares.at(-1) + step);
        }
        return squares;
    }

    function scoreWord(board, squares, laid) {
        let times = 1;
        let sum = 0;
        for (const square of squares) {
            const bonus = laid.has(square) ? bonusOf[square] : '';
            sum += valueOf(board[square]) * (bonus[1] === 'l' ? Number(bonus[0]) : 1);
            times *= bonus[1] === 'w' ? Number(bonus[0]) : 1;
        }
        return sum * times;
    }

    // Looks at laying tiles, given as [square, letter] with a capital for a blank.
    // Returns { error } if they can't go there. Otherwise returns
    // { words: [{ word, score }], bad, score, board }, where bad lists the words
    // that aren't in the dictionary.
    function check(board, tiles) {
        const squares = tiles.map(([square]) => square).sort((a, b) => a - b);
        const laid = new Set(squares);
        const isRow = squares.every((square) => rowOf(square) === rowOf(squares[0]));
        const isColumn = squares.every((square) => colOf(square) === colOf(squares[0]));
        if (!isRow && !isColumn) {
            return { error: 'Tiles must be in one line.' };
        }
        const cells = [...board];
        tiles.forEach(([square, letter]) => {
            cells[square] = letter;
        });
        // A single tile may only make a word one way.
        const step = squares.length > 1 ? (isRow ? 1 : SIZE)
            : squaresThrough(cells, squares[0], 1).length > 1 ? 1 : SIZE;
        const main = squaresThrough(cells, squares[0], step);
        if (squares.some((square) => !main.includes(square))) {
            return { error: 'There is a gap between the tiles.' };
        }
        const crossings = squares.map((square) => squaresThrough(cells, square, SIZE + 1 - step))
            .filter((crossing) => crossing.length > 1);
        if (board[CENTER] === EMPTY && !laid.has(CENTER)) {
            return { error: 'The first word must cover the center.' };
        }
        if (main.length < 2) {
            return { error: 'Words need two letters or more.' };
        }
        if (board[CENTER] !== EMPTY && main.length === squares.length && !crossings.length) {
            return { error: 'Tiles must join a word on the board.' };
        }
        const words = [main, ...crossings].map((list) => ({
            word: list.map((square) => cells[square]).join('').toLowerCase(),
            score: scoreWord(cells, list, laid),
        }));
        return {
            words,
            bad: words.map(({ word }) => word).filter((word) => !globalThis.Dictionary.has(word)),
            score: words.reduce((sum, { score }) => sum + score, 0)
                + (squares.length === RACK_SIZE ? FULL_RACK_BONUS : 0),
            board: cells.join(''),
        };
    }

    // ----- Rules -----

    function start(starter, count) {
        const tiles = shuffle(Object.entries(TILES).map(([tile, [, copies]]) => tile.repeat(copies)).join(''));
        const racks = Array.from({ length: count },
            (_, seat) => tiles.slice(seat * RACK_SIZE, (seat + 1) * RACK_SIZE));
        return {
            count,
            starter,
            turn: starter,
            board: EMPTY.repeat(SQUARES),
            racks,
            bag: tiles.slice(count * RACK_SIZE),
            scores: Array(count).fill(0),
            // Turns in a row without a word.
            passes: 0,
            out: [],
            // What was done last: { seat, words, score, squares }, or { seat, swapped },
            // where nothing swapped is a pass.
            last: null,
            // How it ended: 'out' when someone used all their tiles, or 'stuck'.
            ended: null,
        };
    }

    const activeOf = ({ count, out }) => count - out.length;

    function nextTurn({ turn, count, out }) {
        let next = turn;
        do {
            next = (next + 1) % count;
        } while (out.includes(next));
        return next;
    }

    // Tiles left over count against whoever has them. The player who went out
    // gets those points.
    function finish(state, ended) {
        const left = state.racks.map(rackValue);
        const total = left.reduce((sum, value) => sum + value, 0);
        return {
            ...state,
            ended,
            scores: state.scores.map((score, seat) => score - left[seat]
                + (ended === 'out' && seat === state.turn ? total : 0)),
        };
    }

    const isTile = (tile) => Array.isArray(tile) && tile.length === 2
        && Number.isInteger(tile[0]) && tile[0] >= 0 && tile[0] < SQUARES
        && typeof tile[1] === 'string' && /^[a-zA-Z]$/.test(tile[1]);

    function layTiles(state, seat, tiles) {
        if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > RACK_SIZE
            || !Array.from(tiles).every(isTile)
            || new Set(tiles.map(([square]) => square)).size !== tiles.length
            || tiles.some(([square]) => state.board[square] !== EMPTY)) {
            return null;
        }
        const rack = takeFrom(state.racks[seat],
            tiles.map(([, letter]) => (letter < 'a' ? BLANK : letter)));
        const found = rack === null ? { error: 'Not your tiles.' } : check(state.board, tiles);
        if (found.error || found.bad.length) {
            return null;
        }
        const drawn = state.bag.slice(0, RACK_SIZE - rack.length);
        const next = {
            ...state,
            board: found.board,
            racks: replaceAt(state.racks, seat, rack + drawn),
            bag: state.bag.slice(drawn.length),
            scores: replaceAt(state.scores, seat, state.scores[seat] + found.score),
            passes: 0,
            last: {
                seat, words: found.words.map(({ word }) => word), score: found.score,
                squares: tiles.map(([square]) => square),
            },
        };
        return next.racks[seat] === '' ? finish(next, 'out') : { ...next, turn: nextTurn(next) };
    }

    // Passing is swapping nothing.
    function swap(state, seat, tiles) {
        if (typeof tiles !== 'string' || tiles.length > Math.min(RACK_SIZE, state.bag.length)) {
            return null;
        }
        const rack = takeFrom(state.racks[seat], tiles);
        if (rack === null) {
            return null;
        }
        const next = {
            ...state,
            racks: replaceAt(state.racks, seat, rack + state.bag.slice(0, tiles.length)),
            bag: tiles ? shuffle(state.bag.slice(tiles.length) + tiles) : state.bag,
            passes: state.passes + 1,
            last: { seat, swapped: tiles.length },
        };
        return next.passes >= PASSES_TO_END * activeOf(next) ? finish(next, 'stuck')
            : { ...next, turn: nextTurn(next) };
    }

    // A move is { place: tiles }, as given to check, or { swap: letters }.
    function play(state, seat, move) {
        if (state.ended || seat !== state.turn || !move || typeof move !== 'object') {
            return null;
        }
        return Object.hasOwn(move, 'place') ? layTiles(state, seat, move.place)
            : Object.hasOwn(move, 'swap') ? swap(state, seat, move.swap) : null;
    }

    function result({ ended, scores, out }) {
        if (!ended) {
            return null;
        }
        const best = Math.max(...scores.filter((_, seat) => !out.includes(seat)));
        return {
            winners: scores.flatMap((score, seat) => (
                score === best && !out.includes(seat) ? [seat] : [])),
            reason: ended === 'out' ? 'All the tiles are used.' : 'Nobody could go on.',
        };
    }

    // Others only see how many tiles someone has, and how many are in the bag.
    function view(state, seat, isOver) {
        const { racks, bag, ...rest } = state;
        return {
            ...rest,
            racks: racks.map((rack, i) => (isOver || i === seat ? rack : null)),
            counts: racks.map((rack) => rack.length),
            bagCount: bag.length,
        };
    }

    // Their tiles go back in the bag.
    function drop(state, seat) {
        const next = {
            ...state,
            out: [...state.out, seat],
            racks: replaceAt(state.racks, seat, ''),
            bag: shuffle(state.bag + state.racks[seat]),
        };
        return next.passes >= PASSES_TO_END * activeOf(next) ? finish(next, 'stuck')
            : { ...next, turn: state.turn === seat ? nextTurn(next) : state.turn };
    }

    return {
        seats: { min: 2, max: 4 },
        start, play, result, view, drop, check,
        SIZE, SQUARES, CENTER, EMPTY, BLANK, RACK_SIZE, FULL_RACK_BONUS, TILES,
        bonusOf, rowOf, colOf, valueOf, rackValue, takeFrom,
    };
})();
