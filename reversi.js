(() => {
    'use strict';

    const Rules = globalThis.ReversiRules;
    const { SIZE } = Rules;

    const squaresEl = document.getElementById('squares');
    const discsEl = document.getElementById('discs');

    const sideOf = (state, seat) => (seat === state.starter ? 'Black' : 'White');

    // ----- Computer player -----

    // How often the easy computer moves without thinking. Otherwise it takes as
    // many discs as it can, which is a beginner's mistake too, or a corner.
    const EASY_MISTAKES = 0.4;
    // The hard computer looks further ahead until it runs out of either.
    const LONGEST_THINK_MS = 600;
    const MOST_POSITIONS = 200000;
    // Worth more than any position that isn't finished.
    const WIN = 10000;

    // The search uses a board with a wall around it: 1 for its own discs, -1 for
    // the other player's.
    const WIDTH = SIZE + 2;
    const WALL = 2;
    const DIRECTIONS = [-WIDTH - 1, -WIDTH, -WIDTH + 1, -1, 1, WIDTH - 1, WIDTH, WIDTH + 1];
    const INSIDE = Array.from({ length: SIZE * SIZE }, (_, cell) => walled(cell));
    // A quarter of the board. Corners can't be turned over, and the squares
    // beside them give them away.
    const VALUES = [
        [120, -25, 18, 6],
        [-25, -45, -4, -3],
        [18, -4, 6, 2],
        [6, -3, 2, 1],
    ];
    const SQUARE_VALUES = Array(WIDTH * WIDTH).fill(0);
    // The best squares are tried first, which saves looking at many others.
    const SEARCH_ORDER = [...INSIDE];
    // Each corner, with the three squares next to it.
    const CORNERS = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([down, across]) => {
        const row = down > 0 ? 1 : SIZE;
        const col = across > 0 ? 1 : SIZE;
        const corner = row * WIDTH + col;
        return [corner, [corner + across, corner + down * WIDTH, corner + down * WIDTH + across]];
    });
    const MOVE_VALUE = 9;
    const EDGE_VALUE = 5;

    function walled(cell) {
        return (Math.floor(cell / SIZE) + 1) * WIDTH + (cell % SIZE) + 1;
    }

    INSIDE.forEach((at, cell) => {
        const row = Math.floor(cell / SIZE);
        const col = cell % SIZE;
        SQUARE_VALUES[at] = VALUES[Math.min(row, SIZE - 1 - row)][Math.min(col, SIZE - 1 - col)];
    });
    SEARCH_ORDER.sort((a, b) => SQUARE_VALUES[b] - SQUARE_VALUES[a]);

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // Turns discs over and returns which, or returns null if it isn't allowed.
    function place(board, side, at) {
        let turned = null;
        for (const step of DIRECTIONS) {
            let next = at + step;
            while (board[next] === -side) {
                next += step;
            }
            if (board[next] === side) {
                for (next -= step; next !== at; next -= step) {
                    turned = turned || [];
                    turned.push(next);
                }
            }
        }
        if (turned) {
            board[at] = side;
            for (const each of turned) {
                board[each] = side;
            }
        }
        return turned;
    }

    function takeBack(board, side, at, turned) {
        board[at] = 0;
        for (const each of turned) {
            board[each] = -side;
        }
    }

    function canPlace(board, side, at) {
        return DIRECTIONS.some((step) => {
            let next = at + step;
            if (board[next] !== -side) {
                return false;
            }
            while (board[next] === -side) {
                next += step;
            }
            return board[next] === side;
        });
    }

    // How good an unfinished position is for this side.
    function rate(board, side) {
        let score = 0;
        for (const at of INSIDE) {
            const owner = board[at];
            if (owner) {
                score += owner * side * SQUARE_VALUES[at];
                // Discs beside empty squares give the other player moves.
                if (DIRECTIONS.some((step) => board[at + step] === 0)) {
                    score -= owner * side * EDGE_VALUE;
                }
            } else {
                score += (canPlace(board, side, at) ? MOVE_VALUE : 0)
                    - (canPlace(board, -side, at) ? MOVE_VALUE : 0);
            }
        }
        // Squares beside a corner are no longer bad once it is taken.
        for (const [corner, beside] of CORNERS) {
            if (board[corner]) {
                for (const at of beside) {
                    score -= board[at] * side * (SQUARE_VALUES[at] - 10 * board[at] * board[corner]);
                }
            }
        }
        return score;
    }

    function finalScore(board, side) {
        const lead = INSIDE.reduce((sum, at) => sum + board[at], 0) * side;
        return lead ? Math.sign(lead) * WIN + lead : 0;
    }

    // limits counts the positions seen, and says when to give up.
    function search(board, side, depth, alpha, beta, missed, limits) {
        limits.seen++;
        if (limits.seen > MOST_POSITIONS || performance.now() > limits.end) {
            throw limits;
        }
        if (depth === 0) {
            return rate(board, side);
        }
        let best = -Infinity;
        for (const at of SEARCH_ORDER) {
            const turned = board[at] === 0 ? place(board, side, at) : null;
            if (turned) {
                let score;
                try {
                    score = -search(board, -side, depth - 1, -beta, -Math.max(alpha, best),
                        false, limits);
                } finally {
                    takeBack(board, side, at, turned);
                }
                best = Math.max(best, score);
                if (best >= beta) {
                    return best;
                }
            }
        }
        if (best > -Infinity) {
            return best;
        }
        return missed ? finalScore(board, side)
            : -search(board, -side, depth, -beta, -alpha, true, limits);
    }

    const rest = () => new Promise((resolve) => {
        setTimeout(resolve);
    });

    async function chooseBest({ cells }, seat, moves) {
        const board = new Int8Array(WIDTH * WIDTH).fill(WALL);
        cells.forEach((owner, cell) => {
            board[walled(cell)] = owner === null ? 0 : owner === seat ? 1 : -1;
        });
        const empty = cells.filter((owner) => owner === null).length;
        const limits = { seen: 0, end: performance.now() + LONGEST_THINK_MS };
        // Shuffled so that games differ, then kept with the best move first.
        const ranked = moves.map((cell) => ({ cell, score: 0, order: Math.random() }))
            .sort((a, b) => a.order - b.order);
        try {
            for (let depth = 0; depth < empty; depth++) {
                let alpha = -Infinity;
                for (const move of ranked) {
                    const at = walled(move.cell);
                    const turned = place(board, 1, at);
                    try {
                        move.next = -search(board, -1, depth, -Infinity, -alpha, false, limits);
                    } finally {
                        takeBack(board, 1, at, turned);
                    }
                    alpha = Math.max(alpha, move.next);
                    // Lets the page keep up between moves.
                    await rest();
                }
                // Only a finished look can be trusted.
                for (const move of ranked) {
                    move.score = move.next;
                }
                ranked.sort((a, b) => b.score - a.score);
            }
        } catch (error) {
            if (error !== limits) {
                throw error;
            }
        }
        return ranked[0].cell;
    }

    function chooseMove(state, seat, level) {
        const moves = Rules.moves(state.cells, seat);
        if (level === 'hard') {
            return moves.length === 1 ? moves[0] : chooseBest(state, seat, moves);
        }
        if (Math.random() < EASY_MISTAKES) {
            return pickOne(moves);
        }
        const gains = moves.map((cell) => (CORNERS.some(([corner]) => corner === walled(cell))
            ? Infinity : Rules.flips(state.cells, seat, cell).length));
        const most = Math.max(...gains);
        return pickOne(moves.filter((cell, i) => gains[i] === most));
    }

    // ----- Drawing -----

    const squareEls = Array.from({ length: SIZE * SIZE }, (_, cell) => {
        const square = document.createElement('button');
        square.type = 'button';
        square.className = 'square';
        square.innerHTML = '<span class="disc"></span>';
        square.addEventListener('click', () => versus.play(cell));
        squaresEl.append(square);
        return square;
    });

    function draw({ view, viewer, me, canPlay }) {
        const open = canPlay ? Rules.moves(view.cells, me) : [];
        squareEls.forEach((square, cell) => {
            const seat = view.cells[cell];
            const side = seat === null ? '' : sideOf(view, seat).toLowerCase();
            const isOpen = open.includes(cell);
            square.dataset.side = side;
            square.classList.toggle('open', isOpen);
            square.classList.toggle('last', cell === view.last);
            const place = `Row ${Math.floor(cell / SIZE) + 1}, column ${(cell % SIZE) + 1}`;
            square.setAttribute('aria-label', `${place}, ${side || 'empty'}${
                isOpen ? ', can move here' : ''}${cell === view.last ? ', last move' : ''}`);
        });
        // This player's count is on the left, like their score.
        discsEl.innerHTML = [viewer, 1 - viewer].map((seat) => {
            const side = sideOf(view, seat);
            return `<span class="count ${side.toLowerCase()}"><span class="hidden-text">${side} </span>${
                Rules.count(view.cells, seat)}</span>`;
        }).join(' ');
    }

    function note({ view, result, names }) {
        if (result || !view.passed) {
            return '';
        }
        const name = names[1 - view.turn];
        return `- ${name === 'You' ? 'you' : name} had no move`;
    }

    squaresEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const cell = squareEls.indexOf(document.activeElement);
        if (!step || cell < 0) {
            return;
        }
        event.preventDefault();
        const row = Math.floor(cell / SIZE) + step[0];
        const col = (cell % SIZE) + step[1];
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
            squareEls[row * SIZE + col].focus();
        }
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;

    // The player whose turn it is must be able to move, unless it's over.
    function isValidState(state) {
        const { cells, starter, turn, last, passed } = state;
        return cells.length === SIZE * SIZE && isSeat(starter) && isSeat(turn)
            && cells.every((seat) => seat === null || isSeat(seat))
            && (last === null || isSeat(cells[last])) && typeof passed === 'boolean'
            && (Rules.moves(cells, turn).length > 0 || Boolean(Rules.result(state)));
    }

    // A knock for the disc and for each one that turns over.
    function hear({ view: { cells } }, { view, result }) {
        Sound.place(view.cells.filter((owner, cell) => owner !== cells[cell]).length);
        // Someone has to miss their turn.
        if (view.passed && !result) {
            Sound.alert();
        }
    }

    const versus = Versus.createGame({
        name: 'reversi',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName: sideOf,
        note,
        isLong: ({ view }) => view.last !== null,
    });
})();
