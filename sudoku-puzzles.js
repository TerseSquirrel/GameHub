// Makes Sudoku puzzles. Boards are arrays of 81 numbers, with 0 for empty.
const SudokuPuzzles = (() => {
    'use strict';

    // Easy and Medium need only singles: a cell with one possible number, or a
    // number with one possible cell. Hard also needs pairs and locked numbers.
    const LEVELS = {
        easy: { clues: 40, advanced: false },
        medium: { clues: 30, advanced: false },
        hard: { clues: 24, advanced: true },
    };
    const MAX_TRIES = 60;
    const ALL = 0b111111111;

    const rowOf = (i) => Math.floor(i / 9);
    const colOf = (i) => i % 9;
    const boxOf = (i) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);

    const CELLS = Array.from({ length: 81 }, (_, i) => i);
    // The 27 rows, columns and boxes.
    const UNITS = [rowOf, colOf, boxOf].flatMap((unitOf) => (
        Array.from({ length: 9 }, (_, unit) => CELLS.filter((i) => unitOf(i) === unit))
    ));
    const PEERS = CELLS.map((i) => CELLS.filter((j) => i !== j
        && (rowOf(i) === rowOf(j) || colOf(i) === colOf(j) || boxOf(i) === boxOf(j))));

    // Possible numbers are kept as bits: 1 is bit 0, 9 is bit 8.
    const isSingle = (bits) => bits !== 0 && (bits & (bits - 1)) === 0;
    const toNumber = (bits) => 32 - Math.clz32(bits);

    function countBits(bits) {
        let count = 0;
        for (let rest = bits; rest; rest &= rest - 1) {
            count++;
        }
        return count;
    }

    function shuffle(items) {
        const shuffled = [...items];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    // Solves the way a person would, without guessing. A puzzle this finishes
    // therefore has exactly one solution.
    function isSolvable(puzzle, advanced) {
        const possible = Array(81).fill(ALL);
        let empty = 81;

        const place = (index, bits) => {
            possible[index] = 0;
            empty--;
            for (const peer of PEERS[index]) {
                possible[peer] &= ~bits;
            }
        };

        const remove = (indexes, bits) => {
            let removed = false;
            for (const i of indexes) {
                if (possible[i] & bits) {
                    possible[i] &= ~bits;
                    removed = true;
                }
            }
            return removed;
        };

        const placeSingles = () => {
            let placed = false;
            for (let i = 0; i < 81; i++) {
                if (isSingle(possible[i])) {
                    place(i, possible[i]);
                    placed = true;
                }
            }
            for (const unit of UNITS) {
                let once = 0;
                let more = 0;
                for (const i of unit) {
                    more |= once & possible[i];
                    once |= possible[i];
                }
                once &= ~more;
                for (const i of unit) {
                    const bits = possible[i] & once;
                    if (bits) {
                        place(i, bits);
                        placed = true;
                        break;
                    }
                }
            }
            return placed;
        };

        // When a number's only places in one unit all lie in a second unit,
        // it can be removed from the rest of the second.
        const removeLocked = () => {
            let removed = false;
            for (const unit of UNITS) {
                for (let bits = 1; bits <= ALL; bits <<= 1) {
                    const spots = unit.filter((i) => possible[i] & bits);
                    if (spots.length < 2 || spots.length > 3) {
                        continue;
                    }
                    for (const unitOf of [rowOf, colOf, boxOf]) {
                        const other = unitOf(spots[0]);
                        if (spots.every((i) => unitOf(i) === other)) {
                            const rest = PEERS[spots[0]]
                                .filter((i) => unitOf(i) === other && !spots.includes(i));
                            removed = remove(rest, bits) || removed;
                        }
                    }
                }
            }
            return removed;
        };

        // Two cells of a unit that share the same two numbers use both of them up.
        const removePairs = () => {
            let removed = false;
            for (const unit of UNITS) {
                for (const a of unit) {
                    const bits = possible[a];
                    if (countBits(bits) !== 2) {
                        continue;
                    }
                    const b = unit.find((i) => i > a && possible[i] === bits);
                    if (b !== undefined) {
                        removed = remove(unit.filter((i) => i !== a && i !== b), bits) || removed;
                    }
                }
            }
            return removed;
        };

        puzzle.forEach((number, i) => {
            if (number) {
                place(i, 1 << (number - 1));
            }
        });
        while (empty > 0) {
            if (!placeSingles() && !(advanced && (removeLocked() || removePairs()))) {
                return false;
            }
        }
        return true;
    }

    // Fills a whole board at random, always trying the most limited cell next.
    function fillBoard(board = Array(81).fill(0)) {
        let next = -1;
        let nextBits = 0;
        let fewest = 10;
        for (let i = 0; i < 81; i++) {
            if (board[i]) {
                continue;
            }
            let bits = ALL;
            for (const peer of PEERS[i]) {
                if (board[peer]) {
                    bits &= ~(1 << (board[peer] - 1));
                }
            }
            const count = countBits(bits);
            if (count < fewest) {
                next = i;
                nextBits = bits;
                fewest = count;
            }
        }
        if (next < 0) {
            return board;
        }
        const numbers = [];
        for (let bits = nextBits; bits; bits &= bits - 1) {
            numbers.push(toNumber(bits & -bits));
        }
        for (const number of shuffle(numbers)) {
            board[next] = number;
            if (fillBoard(board)) {
                return board;
            }
        }
        board[next] = 0;
        return null;
    }

    // Empties cells in opposite pairs while the puzzle can still be solved.
    function removeClues(solution, { clues, advanced }) {
        const puzzle = [...solution];
        let left = 81;
        for (const i of shuffle(CELLS.slice(0, 41))) {
            const pair = i === 40 ? [40] : [i, 80 - i];
            if (left - pair.length < clues) {
                continue;
            }
            pair.forEach((j) => { puzzle[j] = 0; });
            if (isSolvable(puzzle, advanced)) {
                left -= pair.length;
            } else {
                pair.forEach((j) => { puzzle[j] = solution[j]; });
            }
        }
        return puzzle;
    }

    // Returns { puzzle, solution }.
    function create(levelName) {
        const level = LEVELS[levelName];
        let made;
        for (let tries = 0; tries < MAX_TRIES; tries++) {
            const solution = fillBoard();
            const puzzle = removeClues(solution, level);
            made = { puzzle, solution };
            // A Hard puzzle that singles can finish isn't hard. Try again.
            if (!level.advanced || !isSolvable(puzzle, false)) {
                break;
            }
        }
        return made;
    }

    return { create, PEERS };
})();
