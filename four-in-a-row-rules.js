// The rules of Four in a Row, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays red.
globalThis.FourInARowRules = (() => {
    'use strict';

    const COLS = 7;
    const ROWS = 6;
    const LENGTH = 4;

    // Every set of four cells in a line. Cells count across from the top left.
    const LINES = [];
    for (const [down, across] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        for (let row = 0; row + down * (LENGTH - 1) < ROWS; row++) {
            for (let col = 0; col < COLS; col++) {
                const lastCol = col + across * (LENGTH - 1);
                if (lastCol >= 0 && lastCol < COLS) {
                    LINES.push(Array.from({ length: LENGTH },
                        (_, i) => (row + down * i) * COLS + col + across * i));
                }
            }
        }
    }

    // last is the cell of the newest disc.
    function start(starter) {
        return { cells: Array(COLS * ROWS).fill(null), starter, turn: starter, last: null };
    }

    // Returns null while the game is going. line has every winning cell, since
    // one disc can finish more than one four.
    function result({ cells }) {
        const lines = LINES.filter(([first, ...rest]) => cells[first] !== null
            && rest.every((cell) => cells[cell] === cells[first]));
        if (lines.length) {
            return { winner: cells[lines[0][0]], line: [...new Set(lines.flat())] };
        }
        return cells.includes(null) ? null
            : { winner: null, line: [], reason: 'The board is full.' };
    }

    // The cell a disc would fall to, or -1 if the column is full.
    function landing({ cells }, col) {
        for (let cell = (ROWS - 1) * COLS + col; cell >= 0; cell -= COLS) {
            if (cells[cell] === null) {
                return cell;
            }
        }
        return -1;
    }

    // Returns the state after dropping a disc, or null if it isn't allowed.
    function play(state, seat, col) {
        if (seat !== state.turn || !Number.isInteger(col) || col < 0 || col >= COLS
            || result(state)) {
            return null;
        }
        const cell = landing(state, col);
        if (cell < 0) {
            return null;
        }
        const cells = [...state.cells];
        cells[cell] = seat;
        return { ...state, cells, turn: 1 - seat, last: cell };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return { COLS, ROWS, LINES, start, result, play, view, landing };
})();
