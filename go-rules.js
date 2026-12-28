// The rules of Go on a 9x9 board, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays black.
//
// A move is one of:
//   a number          places a stone there, counting across from the top left
//   'pass'
//   { dead: [...] }   says which stones are dead, once both have passed. If it
//                     matches what the other player just said, the game is over.
//   'resume'          goes back to playing instead of agreeing
globalThis.GoRules = (() => {
    'use strict';

    const SIZE = 9;
    const POINTS = SIZE * SIZE;
    // Extra points for white, for going second. The half means no draws.
    const KOMI = 7.5;
    // Far more than a real game needs. Keeps a room from growing for ever.
    const MOVE_LIMIT = 500;

    const NEIGHBORS = Array.from({ length: POINTS }, (_, cell) => {
        const row = Math.floor(cell / SIZE);
        const col = cell % SIZE;
        return [[row - 1, col], [row, col - 1], [row, col + 1], [row + 1, col]]
            .filter(([r, c]) => r >= 0 && r < SIZE && c >= 0 && c < SIZE)
            .map(([r, c]) => r * SIZE + c);
    });

    // history has every position so far, as none may come up twice.
    // last is the newest move: a cell, 'pass' or null.
    // While agreeing on dead stones, isScoring is set, dead is the latest offer,
    // offers is how many there have been, and next is who plays if they resume.
    function start(starter) {
        const cells = Array(POINTS).fill(null);
        return {
            cells,
            starter,
            turn: starter,
            last: null,
            moves: 0,
            captures: [0, 0],
            history: [pack(cells)],
            isScoring: false,
            dead: [],
            offers: 0,
            next: null,
            resumes: 0,
            isDone: false,
        };
    }

    // A short text for a position, as many of them are kept.
    function pack(cells) {
        let text = '';
        for (let from = 0; from < POINTS; from += 10) {
            const digits = cells.slice(from, from + 10)
                .map((seat) => (seat === null ? 0 : seat + 1)).join('');
            text += parseInt(digits, 3).toString(36).padStart(4, '0');
        }
        return text;
    }

    // The stones joined to the one at cell, or the empty points joined to an
    // empty one, and everything different that they touch.
    function groupAt(cells, cell) {
        const group = new Set([cell]);
        const edge = new Set();
        for (const member of group) {
            for (const near of NEIGHBORS[member]) {
                (cells[near] === cells[cell] ? group : edge).add(near);
            }
        }
        return { group: [...group], edge: [...edge] };
    }

    const hasLiberty = (cells, { edge }) => edge.some((cell) => cells[cell] === null);

    // Returns { cells, captured }, or { problem } if the stone isn't allowed:
    // 'taken', 'suicide' or 'repeat'.
    function place(state, seat, cell) {
        if (state.cells[cell] !== null) {
            return { problem: 'taken' };
        }
        const cells = [...state.cells];
        cells[cell] = seat;
        let captured = 0;
        for (const near of NEIGHBORS[cell]) {
            if (cells[near] === 1 - seat) {
                const enemy = groupAt(cells, near);
                if (!hasLiberty(cells, enemy)) {
                    captured += enemy.group.length;
                    enemy.group.forEach((stone) => {
                        cells[stone] = null;
                    });
                }
            }
        }
        if (!captured && !hasLiberty(cells, groupAt(cells, cell))) {
            return { problem: 'suicide' };
        }
        return state.history.includes(pack(cells)) ? { problem: 'repeat' } : { cells, captured };
    }

    // Why a stone can't go there, or null if it can.
    const problemAt = (state, seat, cell) => place(state, seat, cell).problem || null;

    const isCell = (value) => Number.isInteger(value) && value >= 0 && value < POINTS;

    // Returns the state after a move, or null if the move isn't allowed.
    function play(state, seat, move) {
        if (seat !== state.turn || state.isDone) {
            return null;
        }
        if (state.isScoring) {
            return move === 'resume' ? resume(state) : offer(state, seat, move);
        }
        const isPass = move === 'pass';
        if (!isPass && !isCell(move)) {
            return null;
        }
        const next = { ...state, turn: 1 - seat, last: move, moves: state.moves + 1 };
        if (!isPass) {
            const { problem, cells, captured } = place(state, seat, move);
            if (problem) {
                return null;
            }
            next.cells = cells;
            next.captures = state.captures.map((count, i) => (i === seat ? count + captured : count));
            next.history = [...state.history, pack(cells)];
        }
        if ((isPass && state.last === 'pass') || next.moves >= MOVE_LIMIT) {
            next.isScoring = true;
            next.next = next.turn;
        }
        return next;
    }

    const canResume = (state) => state.isScoring && state.moves < MOVE_LIMIT;

    // It counts as a move, so that it can't go on for ever.
    function resume(state) {
        return !canResume(state) ? null : {
            ...state,
            turn: state.next,
            last: null,
            moves: state.moves + 1,
            isScoring: false,
            dead: [],
            offers: 0,
            next: null,
            resumes: state.resumes + 1,
        };
    }

    function offer(state, seat, move) {
        if (move === null || typeof move !== 'object' || !Object.hasOwn(move, 'dead')
            || !Array.isArray(move.dead)) {
            return null;
        }
        const { cells } = state;
        const list = [...move.dead];
        const dead = new Set(list);
        // Joined stones live or die together.
        const isAllowed = list.length <= POINTS && dead.size === list.length
            && list.every((cell) => isCell(cell) && cells[cell] !== null)
            && list.every((cell) => NEIGHBORS[cell]
                .every((near) => cells[near] !== cells[cell] || dead.has(near)));
        if (!isAllowed) {
            return null;
        }
        list.sort((a, b) => a - b);
        const isAgreed = state.offers > 0 && String(list) === String(state.dead);
        return {
            ...state,
            dead: list,
            offers: state.offers + 1,
            turn: 1 - seat,
            isDone: isAgreed,
        };
    }

    // A seat has a point if its stone is there, or it alone surrounds it.
    // Returns the seat with each point, or null, and what each seat has in all.
    function score({ cells, starter }, dead) {
        const left = [...cells];
        dead.forEach((cell) => {
            left[cell] = null;
        });
        const owners = [...left];
        const seen = new Set();
        left.forEach((seat, cell) => {
            if (seat !== null || seen.has(cell)) {
                return;
            }
            const { group, edge } = groupAt(left, cell);
            const around = new Set(edge.map((near) => left[near]));
            group.forEach((point) => {
                seen.add(point);
                owners[point] = around.size === 1 ? [...around][0] : null;
            });
        });
        const totals = [0, 1].map((seat) => owners.filter((owner) => owner === seat).length
            + (seat === starter ? 0 : KOMI));
        return { owners, totals };
    }

    // Returns null while the game is going.
    function result(state) {
        if (!state.isDone) {
            return null;
        }
        const { totals } = score(state, state.dead);
        const black = totals[state.starter];
        const white = totals[1 - state.starter];
        return {
            winner: totals[0] > totals[1] ? 0 : 1,
            reason: `Black ${black}, White ${white}.`,
        };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return {
        SIZE, KOMI, start, result, play, view, problemAt, canResume, groupAt, score,
    };
})();
