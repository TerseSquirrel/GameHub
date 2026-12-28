// The rules of Tic-Tac-Toe, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays X.
globalThis.TicTacToeRules = (() => {
    'use strict';

    const LINES = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6],
    ];

    function start(starter) {
        return { cells: Array(9).fill(null), starter, turn: starter };
    }

    // Returns null while the game is going. The winner of a draw is null.
    function result({ cells }) {
        const line = LINES.find(([a, b, c]) => cells[a] !== null
            && cells[a] === cells[b] && cells[a] === cells[c]);
        if (line) {
            return { winner: cells[line[0]], line };
        }
        return cells.includes(null) ? null : { winner: null, line: [] };
    }

    // Returns the state after a move, or null if the move isn't allowed.
    function play(state, seat, cell) {
        if (seat !== state.turn || !Number.isInteger(cell) || state.cells[cell] !== null
            || result(state)) {
            return null;
        }
        const cells = [...state.cells];
        cells[cell] = seat;
        return { ...state, cells, turn: 1 - seat };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return { start, result, play, view };
})();
