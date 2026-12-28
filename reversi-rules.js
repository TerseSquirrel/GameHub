// The rules of Reversi, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays Black.
globalThis.ReversiRules = (() => {
    'use strict';

    const SIZE = 8;
    const STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

    function start(starter) {
        const cells = Array(SIZE * SIZE).fill(null);
        cells[28] = starter;
        cells[35] = starter;
        cells[27] = 1 - starter;
        cells[36] = 1 - starter;
        // passed is whether the other player just had to miss a turn.
        return { cells, starter, turn: starter, last: null, passed: false };
    }

    // The discs that a move would turn over. None means it isn't allowed.
    function flips(cells, seat, cell) {
        if (cells[cell] !== null) {
            return [];
        }
        return STEPS.flatMap(([down, across]) => {
            const line = [];
            let row = Math.floor(cell / SIZE) + down;
            let col = (cell % SIZE) + across;
            while (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
                const owner = cells[row * SIZE + col];
                if (owner === seat) {
                    return line;
                }
                if (owner === null) {
                    return [];
                }
                line.push(row * SIZE + col);
                row += down;
                col += across;
            }
            return [];
        });
    }

    function moves(cells, seat) {
        return cells.flatMap((owner, cell) => (flips(cells, seat, cell).length ? [cell] : []));
    }

    const count = (cells, seat) => cells.filter((owner) => owner === seat).length;

    // Returns null while either player can move. The winner of a draw is null.
    function result({ cells }) {
        if (moves(cells, 0).length || moves(cells, 1).length) {
            return null;
        }
        const counts = [count(cells, 0), count(cells, 1)];
        const winner = counts[0] === counts[1] ? null : counts[0] > counts[1] ? 0 : 1;
        const reason = `${Math.max(...counts)} discs to ${Math.min(...counts)}`;
        return {
            winner,
            reason: cells.includes(null) ? `Neither side can move. ${reason}.` : `${reason}.`,
        };
    }

    // Returns the state after a move, or null if the move isn't allowed. A
    // player who can't move misses their turn.
    function play(state, seat, cell) {
        if (seat !== state.turn || !Number.isInteger(cell) || cell < 0
            || cell >= SIZE * SIZE) {
            return null;
        }
        const turned = flips(state.cells, seat, cell);
        if (!turned.length) {
            return null;
        }
        const cells = [...state.cells];
        for (const each of [cell, ...turned]) {
            cells[each] = seat;
        }
        const passed = !moves(cells, 1 - seat).length && moves(cells, seat).length > 0;
        return { ...state, cells, turn: passed ? seat : 1 - seat, last: cell, passed };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return { SIZE, start, flips, moves, count, result, play, view };
})();
