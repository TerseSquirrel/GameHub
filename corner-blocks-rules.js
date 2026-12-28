// The rules of Corner Blocks, shared by the page and the online rooms.
globalThis.CornerBlocksRules = (() => {
    'use strict';

    // Every shape of one to five squares, not counting turned or flipped ones.
    const PIECES = [
        { name: 'one square', rows: ['X'] },
        { name: 'two squares', rows: ['XX'] },
        { name: 'three in a line', rows: ['XXX'] },
        { name: 'three in a corner', rows: ['XX', 'X.'] },
        { name: 'four in a line', rows: ['XXXX'] },
        { name: 'four in an L', rows: ['XXX', 'X..'] },
        { name: 'four in a T', rows: ['XXX', '.X.'] },
        { name: 'four in a block', rows: ['XX', 'XX'] },
        { name: 'four in a step', rows: ['XX.', '.XX'] },
        { name: 'five in a line', rows: ['XXXXX'] },
        { name: 'five in an L', rows: ['XXXX', 'X...'] },
        { name: 'five in a Y', rows: ['XXXX', '.X..'] },
        { name: 'five in an N', rows: ['XXX.', '..XX'] },
        { name: 'five in a P', rows: ['XXX', 'XX.'] },
        { name: 'five in a U', rows: ['XXX', 'X.X'] },
        { name: 'five in a corner', rows: ['XXX', 'X..', 'X..'] },
        { name: 'five in a T', rows: ['XXX', '.X.', '.X.'] },
        { name: 'five in a W', rows: ['XX.', '.XX', '..X'] },
        { name: 'five in a Z', rows: ['XX.', '.X.', '.XX'] },
        { name: 'five in an F', rows: ['.XX', 'XX.', '.X.'] },
        { name: 'five in a plus', rows: ['.X.', 'XXX', '.X.'] },
    ];
    const TURNS = 8;
    const EMPTY = '.';
    const SMALL_SIZE = 14;
    const LARGE_SIZE = 20;
    const SIDES = [[-1, 0], [0, 1], [1, 0], [0, -1]];
    const CORNERS = [[-1, -1], [-1, 1], [1, 1], [1, -1]];

    // ----- Shapes -----

    // Moves a shape's squares to touch the top and left, in reading order.
    function settle(squares) {
        const top = Math.min(...squares.map(([row]) => row));
        const left = Math.min(...squares.map(([, col]) => col));
        return squares.map(([row, col]) => [row - top, col - left])
            .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    }

    // A piece each way round: 0 to 3 are quarter turns, and 4 to 7 are the same
    // after flipping it.
    function turnPiece({ rows }) {
        let squares = rows.flatMap((text, row) => [...text].flatMap(
            (mark, col) => (mark === 'X' ? [[row, col]] : [])));
        return Array.from({ length: TURNS }, (_, turn) => {
            if (turn === TURNS / 2) {
                squares = squares.map(([row, col]) => [row, -col]);
            }
            const shape = settle(squares);
            squares = squares.map(([row, col]) => [col, -row]);
            return shape;
        });
    }

    const SHAPES = PIECES.map(turnPiece);
    const sizeOf = (piece) => SHAPES[piece][0].length;
    // The turns that look different, for each piece.
    const WAYS = SHAPES.map((shapes) => {
        const looks = shapes.map((shape) => shape.join(' '));
        return looks.map((_, turn) => turn).filter((turn) => looks.indexOf(looks[turn]) === turn);
    });

    // ----- The board -----

    const isOn = (size, row, col) => row >= 0 && row < size && col >= 0 && col < size;

    // The corner where each player starts, going round the board.
    function startOf(size, count, seat) {
        const last = size - 1;
        const starts = count === 2 ? [[0, 0], [last, last]]
            : [[0, 0], [0, last], [last, last], [last, 0]];
        return starts[seat];
    }

    const touches = ({ board, size }, mark, row, col, steps) => steps.some(
        ([down, right]) => isOn(size, row + down, col + right)
            && board[(row + down) * size + col + right] === mark);

    // The empty squares where a player's next piece could start.
    function spotsFor(state, seat) {
        const { board, size, count } = state;
        const mark = String(seat);
        if (!board.includes(mark)) {
            return [startOf(size, count, seat)];
        }
        const spots = [];
        for (let square = 0; square < board.length; square++) {
            const row = Math.floor(square / size);
            const col = square % size;
            if (board[square] === EMPTY && touches(state, mark, row, col, CORNERS)
                && !touches(state, mark, row, col, SIDES)) {
                spots.push([row, col]);
            }
        }
        return spots;
    }

    // Marks what matters to one player: 0 can't be used, 1 is free, and 2 is free
    // and one of their spots.
    function mapFor(state, seat) {
        const { board, size } = state;
        const mark = String(seat);
        const map = new Uint8Array(board.length);
        for (let square = 0; square < board.length; square++) {
            map[square] = board[square] === EMPTY
                && !touches(state, mark, Math.floor(square / size), square % size, SIDES) ? 1 : 0;
        }
        const spots = spotsFor(state, seat).filter(([row, col]) => map[row * size + col]);
        spots.forEach(([row, col]) => {
            map[row * size + col] = 2;
        });
        return { map, size, spots };
    }

    // Whether a shape can go with its top left at a place.
    function fits({ map, size }, shape, top, left) {
        let isJoined = false;
        for (const [row, col] of shape) {
            if (!isOn(size, top + row, left + col)) {
                return false;
            }
            const kind = map[(top + row) * size + left + col];
            if (!kind) {
                return false;
            }
            isJoined ||= kind === 2;
        }
        return isJoined;
    }

    // Calls found({ piece, turn, row, col }) for every move with the given pieces,
    // until it returns true. A move that uses two spots is found twice.
    function eachMove(area, pieces, found) {
        for (const piece of pieces) {
            for (const turn of WAYS[piece]) {
                const shape = SHAPES[piece][turn];
                for (const [spotRow, spotCol] of area.spots) {
                    for (const [down, right] of shape) {
                        const row = spotRow - down;
                        const col = spotCol - right;
                        if (fits(area, shape, row, col) && found({ piece, turn, row, col })) {
                            return true;
                        }
                    }
                }
            }
        }
        return false;
    }

    const canMove = (state, seat) => eachMove(mapFor(state, seat), state.left[seat], () => true);

    // ----- Playing -----

    // state has:
    //   size    squares along each side of the board
    //   board   a seat or a dot for every square
    //   left    each seat's unused pieces, smallest first
    //   turn    who plays, if it isn't over
    //   done    who can't place any more pieces. That never changes back.
    //   out     who has left
    //   last    the squares of each seat's latest piece
    //   isOver  whether everyone is done
    function start(starter, count) {
        const size = count === 2 ? SMALL_SIZE : LARGE_SIZE;
        return {
            count,
            size,
            board: EMPTY.repeat(size * size),
            left: Array.from({ length: count }, () => PIECES.map((_, piece) => piece)),
            turn: starter,
            done: Array(count).fill(false),
            out: Array(count).fill(false),
            last: Array(count).fill(null),
            isOver: false,
        };
    }

    const replace = (list, index, value) => list.map((old, i) => (i === index ? value : old));

    // Gives the turn to the next player who can use it.
    function advance(state) {
        let { done } = state;
        for (let i = 1; i <= state.count; i++) {
            const seat = (state.turn + i) % state.count;
            if (state.out[seat] || done[seat]) {
                continue;
            }
            if (canMove(state, seat)) {
                return { ...state, done, turn: seat };
            }
            done = replace(done, seat, true);
        }
        return { ...state, done, isOver: true };
    }

    // A move is { piece, turn, row, col }, where row and col are the top left of
    // the piece's outline.
    function play(state, seat, move) {
        const {
            piece, turn, row, col,
        } = move ?? {};
        if (state.isOver || seat !== state.turn || ![piece, turn, row, col].every(Number.isInteger)
            || turn < 0 || turn >= TURNS || !state.left[seat].includes(piece)) {
            return null;
        }
        const shape = SHAPES[piece][turn];
        if (!fits(mapFor(state, seat), shape, row, col)) {
            return null;
        }
        const squares = shape.map(([down, right]) => (row + down) * state.size + col + right);
        const board = [...state.board];
        squares.forEach((square) => {
            board[square] = String(seat);
        });
        return advance({
            ...state,
            board: board.join(''),
            left: replace(state.left, seat, state.left[seat].filter((other) => other !== piece)),
            last: replace(state.last, seat, squares),
        });
    }

    // How many squares a player has covered.
    function scoreOf({ left }, seat) {
        const unused = left[seat].reduce((sum, piece) => sum + sizeOf(piece), 0);
        return PIECES.reduce((sum, _, piece) => sum + sizeOf(piece), 0) - unused;
    }

    function result(state) {
        const here = state.out.map((_, seat) => seat).filter((seat) => !state.out[seat]);
        if (here.length < 2) {
            return { winners: here, reason: 'Everyone else left.' };
        }
        if (!state.isOver) {
            return null;
        }
        const best = Math.max(...here.map((seat) => scoreOf(state, seat)));
        return {
            winners: here.filter((seat) => scoreOf(state, seat) === best),
            reason: `${best} squares covered.`,
        };
    }

    function drop(state, seat) {
        const next = { ...state, out: replace(state.out, seat, true) };
        return state.turn === seat && !state.isOver ? advance(next) : next;
    }

    return {
        PIECES,
        SHAPES,
        WAYS,
        EMPTY,
        seats: { min: 2, max: 4 },
        start,
        play,
        result,
        view: (state) => state,
        canAct: ({ turn, isOver }, seat) => !isOver && turn === seat,
        drop,
        sizeOf,
        scoreOf,
        spotsFor,
        mapFor,
        fits,
        eachMove,
    };
})();
