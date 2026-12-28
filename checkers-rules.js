// The rules of American checkers, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays Red.
//
// Only the 32 dark squares are used. They are numbered from the top left, four
// to a row. Seat 0 starts at the bottom and moves up.
globalThis.CheckersRules = (() => {
    'use strict';

    const SQUARES = 32;
    const START_PIECES = 12;
    const NONE = 0;
    // The men of seats 0 and 1. Adding 1 makes a king.
    const MEN = [1, 3];
    // Turns without a capture or a man moving, counting both players.
    const QUIET_LIMIT = 80;
    const REPEAT_LIMIT = 3;

    const isKing = (piece) => piece === 2 || piece === 4;
    // Only for squares with a piece.
    const seatOf = (piece) => (piece > 2 ? 1 : 0);
    const homeRow = (seat) => (seat === 0 ? 0 : 7);

    // ----- Board -----

    const rowOf = (square) => square >> 2;
    const colOf = (square) => (square % 4) * 2 + (rowOf(square) % 2 ? 0 : 1);

    function squareAt(row, col) {
        return row >= 0 && row < 8 && col >= 0 && col < 8 && (row + col) % 2
            ? row * 4 + (col >> 1) : -1;
    }

    // The first two directions go up and the others go down, so men use one
    // half and kings use all.
    const DIRECTIONS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    const reach = (distance) => Array.from({ length: SQUARES }, (_, square) => DIRECTIONS
        .map(([row, col]) => squareAt(rowOf(square) + row * distance, colOf(square) + col * distance)));
    const STEPS = reach(1);
    const JUMPS = reach(2);

    const firstDirection = (piece) => (piece === MEN[1] ? 2 : 0);
    const lastDirection = (piece) => (piece === MEN[0] ? 2 : 4);

    // The square that is jumped over.
    const between = (from, to) => squareAt(
        (rowOf(from) + rowOf(to)) / 2, (colOf(from) + colOf(to)) / 2,
    );
    const isJump = (path) => Math.abs(rowOf(path[0]) - rowOf(path[1])) === 2;

    // ----- Moves -----

    function addJumps(cells, piece, path, taken, moves) {
        const from = path[path.length - 1];
        let goesOn = false;
        // A man stops when it becomes a king. It can't jump back anyway.
        for (let d = firstDirection(piece); d < lastDirection(piece); d++) {
            const over = STEPS[from][d];
            const to = JUMPS[from][d];
            // Jumping can come back to the square it started from.
            if (to >= 0 && (cells[to] === NONE || to === path[0]) && cells[over] !== NONE
                && seatOf(cells[over]) !== seatOf(piece) && !taken.includes(over)) {
                goesOn = true;
                addJumps(cells, piece, [...path, to], [...taken, over], moves);
            }
        }
        if (!goesOn && taken.length) {
            moves.push(path);
        }
    }

    // Every move a seat can make. Each is the list of squares the piece visits.
    function movesFor(cells, seat) {
        const steps = [];
        const jumps = [];
        for (let from = 0; from < SQUARES; from++) {
            const piece = cells[from];
            if (piece !== NONE && seatOf(piece) === seat) {
                addJumps(cells, piece, [from], [], jumps);
                for (let d = firstDirection(piece); d < lastDirection(piece) && !jumps.length; d++) {
                    const to = STEPS[from][d];
                    if (to >= 0 && cells[to] === NONE) {
                        steps.push([from, to]);
                    }
                }
            }
        }
        return jumps.length ? jumps : steps;
    }

    // The board after a move, or after the first part of a long jump.
    function applyPath(cells, path) {
        const next = [...cells];
        const to = path[path.length - 1];
        const piece = cells[path[0]];
        next[path[0]] = NONE;
        if (path.length > 1 && isJump(path)) {
            for (let i = 1; i < path.length; i++) {
                next[between(path[i - 1], path[i])] = NONE;
            }
        }
        const crowned = !isKing(piece) && rowOf(to) === homeRow(seatOf(piece));
        next[to] = crowned ? piece + 1 : piece;
        return next;
    }

    // ----- Rules -----

    const keyOf = (cells, turn) => cells.join('') + turn;

    function start(starter) {
        const cells = Array.from({ length: SQUARES }, (_, square) => (
            square < START_PIECES ? MEN[1] : square >= SQUARES - START_PIECES ? MEN[0] : NONE));
        return {
            cells,
            starter,
            turn: starter,
            // Turns since the last capture or man's move, and the positions
            // since then. Earlier ones can't come back.
            quiet: 0,
            seen: [keyOf(cells, starter)],
            last: null,
        };
    }

    // Returns the state after a move, or null if the move isn't allowed.
    function play(state, seat, move) {
        if (seat !== state.turn || !Array.isArray(move) || result(state)) {
            return null;
        }
        const path = movesFor(state.cells, seat).find((legal) => legal.length === move.length
            && legal.every((square, i) => square === move[i]));
        if (!path) {
            return null;
        }
        const cells = applyPath(state.cells, path);
        const turn = 1 - seat;
        const isQuiet = isKing(state.cells[path[0]]) && !isJump(path);
        const key = keyOf(cells, turn);
        return {
            ...state,
            cells,
            turn,
            quiet: isQuiet ? state.quiet + 1 : 0,
            seen: isQuiet ? [...state.seen, key] : [key],
            last: path,
        };
    }

    const sideName = (state, seat) => (seat === state.starter ? 'Red' : 'White');

    // Returns null while the game is going. The winner of a draw is null.
    function result(state) {
        const { cells, turn, quiet, seen } = state;
        if (!movesFor(cells, turn).length) {
            const hasPieces = cells.some((piece) => piece !== NONE && seatOf(piece) === turn);
            return {
                winner: 1 - turn,
                reason: `${sideName(state, turn)} has no ${hasPieces ? 'moves' : 'pieces'} left.`,
            };
        }
        const current = seen[seen.length - 1];
        if (seen.filter((key) => key === current).length >= REPEAT_LIMIT) {
            return { winner: null, reason: 'The same position came up three times.' };
        }
        if (quiet >= QUIET_LIMIT) {
            return { winner: null, reason: '40 moves each without progress.' };
        }
        return null;
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return {
        start, result, play, view,
        movesFor, applyPath, isJump, isKing, seatOf, rowOf, colOf, squareAt, sideName, keyOf,
    };
})();
