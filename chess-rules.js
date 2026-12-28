// The rules of Chess, used by the page, its computer player and the online rooms.
// Players are numbered by seat, 0 and 1. Whoever starts plays White.
//
// A move is { from, to }, with promotion: 'q', 'r', 'b' or 'n' when a pawn gets
// to the end, and offerDraw: true to offer a draw with it. The other player can
// then play 'accept-draw' instead of a move. Any other move turns it down.
//
// Squares are numbered from 0 at a8, along the rows, to 63 at h1.
globalThis.ChessRules = (() => {
    'use strict';

    const SIZE = 8;
    const WHITE = 1;
    const BLACK = -1;
    const [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING] = [1, 2, 3, 4, 5, 6];
    // Pieces as they are written in a board, white ones in capitals.
    const LETTERS = '.PNBRQK';
    const PROMOTIONS = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT };

    const START = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR';
    const NO_SQUARE = -1;
    const REPEATS = 3;
    // Fifty moves by each player.
    const QUIET_LIMIT = 100;

    // Each way of castling is one bit, kept until its king or rook moves.
    const CASTLES = [
        { bit: 1, side: WHITE, king: 60, rook: 63 },
        { bit: 2, side: WHITE, king: 60, rook: 56 },
        { bit: 4, side: BLACK, king: 4, rook: 7 },
        { bit: 8, side: BLACK, king: 4, rook: 0 },
    ];
    const ALL_CASTLES = 15;

    // ----- Where pieces can reach -----

    const STRAIGHT = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const JUMPS = [[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]];

    // For each square, a list of the squares in each direction, nearest first.
    function reach(directions, distance) {
        return Array.from({ length: SIZE * SIZE }, (_, square) => directions
            .map(([rows, cols]) => {
                const ray = [];
                let row = Math.floor(square / SIZE) + rows;
                let col = (square % SIZE) + cols;
                while (ray.length < distance && row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
                    ray.push(row * SIZE + col);
                    row += rows;
                    col += cols;
                }
                return ray;
            })
            .filter((ray) => ray.length));
    }

    const STRAIGHT_RAYS = reach(STRAIGHT, SIZE);
    const DIAGONAL_RAYS = reach(DIAGONAL, SIZE);
    const KNIGHT_RAYS = reach(JUMPS, 1);
    const KING_RAYS = reach([...STRAIGHT, ...DIAGONAL], 1);
    const RAYS = {
        [KNIGHT]: KNIGHT_RAYS,
        [BISHOP]: DIAGONAL_RAYS,
        [ROOK]: STRAIGHT_RAYS,
        [QUEEN]: STRAIGHT_RAYS.map((rays, square) => [...rays, ...DIAGONAL_RAYS[square]]),
        [KING]: KING_RAYS,
    };
    // White pawns go up the board, which is towards square 0.
    const WHITE_PAWN_HITS = reach([[-1, -1], [-1, 1]], 1).map((rays) => rays.flat());
    const BLACK_PAWN_HITS = reach([[1, -1], [1, 1]], 1).map((rays) => rays.flat());

    // The castling that is still possible after something leaves or lands on a square.
    const KEEPS = Array(SIZE * SIZE).fill(ALL_CASTLES);
    for (const { bit, king, rook } of CASTLES) {
        KEEPS[king] &= ~bit;
        KEEPS[rook] &= ~bit;
    }

    // ----- Positions -----
    // The working copy of a game, changed in place for speed. The computer player
    // uses these too. Pieces are positive for White and negative for Black, and
    // moves are packed into a number: from, to and promotion.

    const fromOf = (move) => move & 63;
    const toOf = (move) => (move >> 6) & 63;
    const promotionOf = (move) => move >> 12;

    // Reads a key made by keyOf.
    function readKey(key, quiet = 0) {
        const [board, side, castling, ep] = key.split(' ');
        const cells = Int8Array.from(board, (letter) => {
            const kind = LETTERS.indexOf(letter.toUpperCase());
            return LETTERS.includes(letter) ? kind : -kind;
        });
        return {
            cells, side: Number(side), castling: Number(castling), ep: Number(ep), quiet,
        };
    }

    // Positions with the same key are the same for the rule about repeating.
    function keyOf({ cells, side, castling, ep }) {
        const board = Array.from(cells, (piece) => (piece < 0
            ? LETTERS[-piece].toLowerCase() : LETTERS[piece])).join('');
        return `${board} ${side} ${castling} ${ep}`;
    }

    function isAttacked(cells, square, side) {
        const pawnHits = (side === WHITE ? BLACK_PAWN_HITS : WHITE_PAWN_HITS)[square];
        for (const from of pawnHits) {
            if (cells[from] === PAWN * side) {
                return true;
            }
        }
        for (const [from] of KNIGHT_RAYS[square]) {
            if (cells[from] === KNIGHT * side) {
                return true;
            }
        }
        for (const [from] of KING_RAYS[square]) {
            if (cells[from] === KING * side) {
                return true;
            }
        }
        return isSeenBy(cells, STRAIGHT_RAYS[square], ROOK * side, QUEEN * side)
            || isSeenBy(cells, DIAGONAL_RAYS[square], BISHOP * side, QUEEN * side);
    }

    function isSeenBy(cells, rays, slider, queen) {
        for (const ray of rays) {
            for (const from of ray) {
                const piece = cells[from];
                if (piece) {
                    if (piece === slider || piece === queen) {
                        return true;
                    }
                    break;
                }
            }
        }
        return false;
    }

    const isInCheck = ({ cells }, side) => isAttacked(cells, cells.indexOf(KING * side), -side);

    // Every move that follows how the pieces go, even if it leaves the king in
    // check. With onlyBig, just captures and promotions.
    function findMoves(position, onlyBig = false) {
        const { cells, side } = position;
        const moves = [];
        for (let from = 0; from < cells.length; from++) {
            const kind = cells[from] * side;
            if (kind === PAWN) {
                findPawnMoves(position, from, onlyBig, moves);
            } else if (kind > 0) {
                for (const ray of RAYS[kind][from]) {
                    for (const to of ray) {
                        const other = cells[to] * side;
                        if (other < 0 || (other === 0 && !onlyBig)) {
                            moves.push(from | (to << 6));
                        }
                        if (other) {
                            break;
                        }
                    }
                }
            }
        }
        if (!onlyBig && position.castling) {
            findCastles(position, moves);
        }
        return moves;
    }

    function findPawnMoves({ cells, side, ep }, from, onlyBig, moves) {
        const isLast = (square) => square < SIZE || square >= SIZE * (SIZE - 1);
        const add = (to) => {
            if (isLast(to)) {
                for (let kind = QUEEN; kind >= KNIGHT; kind--) {
                    moves.push(from | (to << 6) | (kind << 12));
                }
            } else {
                moves.push(from | (to << 6));
            }
        };
        for (const to of (side === WHITE ? WHITE_PAWN_HITS : BLACK_PAWN_HITS)[from]) {
            if (cells[to] * side < 0 || to === ep) {
                add(to);
            }
        }
        const ahead = from - SIZE * side;
        if (cells[ahead] || (onlyBig && !isLast(ahead))) {
            return;
        }
        add(ahead);
        const startRow = side === WHITE ? SIZE - 2 : 1;
        const twoAhead = ahead - SIZE * side;
        if (!onlyBig && Math.floor(from / SIZE) === startRow && !cells[twoAhead]) {
            add(twoAhead);
        }
    }

    // The king can't castle out of check or through it.
    function findCastles({ cells, side, castling }, moves) {
        for (const { bit, side: owner, king, rook } of CASTLES) {
            if (!(castling & bit) || owner !== side) {
                continue;
            }
            const step = Math.sign(rook - king);
            let square = king + step;
            while (!cells[square]) {
                square += step;
            }
            if (square === rook && !isAttacked(cells, king, -side)
                && !isAttacked(cells, king + step, -side)) {
                moves.push(king | ((king + 2 * step) << 6));
            }
        }
    }

    // Returns what undoMove needs to put the position back.
    function makeMove(position, move) {
        const { cells, side, castling, ep, quiet } = position;
        const from = fromOf(move);
        const to = toOf(move);
        const piece = cells[from];
        const captured = cells[to];
        const isPawn = piece === PAWN * side;
        cells[from] = 0;
        cells[to] = promotionOf(move) * side || piece;
        position.ep = NO_SQUARE;
        if (isPawn && to === ep) {
            cells[to + SIZE * side] = 0;
        } else if (isPawn && Math.abs(to - from) === 2 * SIZE) {
            position.ep = (from + to) / 2;
        } else if (piece === KING * side && Math.abs(to - from) === 2) {
            cells[to > from ? to + 1 : to - 2] = 0;
            cells[(from + to) / 2] = ROOK * side;
        }
        position.castling &= KEEPS[from] & KEEPS[to];
        position.quiet = isPawn || captured ? 0 : quiet + 1;
        position.side = -side;
        return { move, piece, captured, castling, ep, quiet };
    }

    function undoMove(position, { move, piece, captured, castling, ep, quiet }) {
        const { cells } = position;
        const side = -position.side;
        const from = fromOf(move);
        const to = toOf(move);
        cells[from] = piece;
        cells[to] = captured;
        if (piece === PAWN * side && to === ep) {
            cells[to + SIZE * side] = -PAWN * side;
        } else if (piece === KING * side && Math.abs(to - from) === 2) {
            cells[to > from ? to + 1 : to - 2] = ROOK * side;
            cells[(from + to) / 2] = 0;
        }
        position.side = side;
        position.castling = castling;
        position.ep = ep;
        position.quiet = quiet;
    }

    function findLegalMoves(position) {
        const { side } = position;
        return findMoves(position).filter((move) => {
            const undo = makeMove(position, move);
            const isSafe = !isInCheck(position, side);
            undoMove(position, undo);
            return isSafe;
        });
    }

    // Whether no moves at all could lead to checkmate: only kings, with one knight
    // or with bishops that all stay on the same color.
    function isTooFewPieces(cells) {
        let knights = 0;
        const bishops = [0, 0];
        for (let square = 0; square < cells.length; square++) {
            const kind = Math.abs(cells[square]);
            if (kind === KNIGHT) {
                knights++;
            } else if (kind === BISHOP) {
                bishops[(Math.floor(square / SIZE) + square) % 2]++;
            } else if (kind && kind !== KING) {
                return false;
            }
        }
        return knights ? knights === 1 && !bishops[0] && !bishops[1] : !bishops[0] || !bishops[1];
    }

    // ----- Rules -----

    const sideOf = (state, seat) => (seat === state.starter ? WHITE : BLACK);
    const positionOf = ({ history, quiet }) => readKey(history.at(-1), quiet);

    // board       the 64 squares as letters, with '.' for empty
    // castling    the bits in CASTLES that are left
    // ep          the square a pawn can be captured on in passing, or -1
    // quiet       moves since a pawn moved or something was captured
    // history     the keys of the positions since then, with the present one last
    // last        the last move, as { from, to }
    // draw        '', 'offered', 'declined' or 'agreed'
    function start(starter) {
        return {
            board: START,
            starter,
            turn: starter,
            castling: ALL_CASTLES,
            ep: NO_SQUARE,
            quiet: 0,
            history: [`${START} ${WHITE} ${ALL_CASTLES} ${NO_SQUARE}`],
            last: null,
            draw: '',
        };
    }

    // The allowed moves of whoever is next, in the form play takes.
    function legalMoves(state) {
        return findLegalMoves(positionOf(state)).map((move) => {
            const kind = promotionOf(move);
            const promotion = Object.keys(PROMOTIONS).find((name) => PROMOTIONS[name] === kind);
            return {
                from: fromOf(move), to: toOf(move), ...(promotion && { promotion }), packed: move,
            };
        });
    }

    const isCheck = (state) => isInCheck(positionOf(state), sideOf(state, state.turn));

    // Returns null while the game is going. The winner of a draw is null.
    function result(state) {
        if (state.draw === 'agreed') {
            return { winner: null, reason: 'By agreement.' };
        }
        const position = positionOf(state);
        if (!findLegalMoves(position).length) {
            return isInCheck(position, position.side)
                ? { winner: 1 - state.turn, reason: 'By checkmate.' }
                : { winner: null, reason: 'By stalemate.' };
        }
        if (isTooFewPieces(position.cells)) {
            return { winner: null, reason: 'Too few pieces left to win.' };
        }
        const now = state.history.at(-1);
        if (state.history.filter((key) => key === now).length >= REPEATS) {
            return { winner: null, reason: 'The same position three times.' };
        }
        return state.quiet < QUIET_LIMIT ? null
            : { winner: null, reason: 'Fifty moves with no capture or pawn move.' };
    }

    // Returns the state after a move, or null if the move isn't allowed.
    function play(state, seat, move) {
        if (seat !== state.turn || !move || result(state)) {
            return null;
        }
        if (move === 'accept-draw') {
            return state.draw === 'offered' ? { ...state, draw: 'agreed' } : null;
        }
        const { from, to, promotion, offerDraw } = move;
        const legal = legalMoves(state).find((option) => option.from === from
            && option.to === to && option.promotion === promotion);
        if (!legal || (offerDraw !== undefined && typeof offerDraw !== 'boolean')) {
            return null;
        }
        const position = positionOf(state);
        makeMove(position, legal.packed);
        // It only counts as a different position if a pawn can really be captured.
        const { ep } = position;
        if (ep !== NO_SQUARE && !findLegalMoves(position).some((reply) => toOf(reply) === ep
            && Math.abs(position.cells[fromOf(reply)]) === PAWN)) {
            position.ep = NO_SQUARE;
        }
        const key = keyOf(position);
        return {
            ...state,
            board: key.split(' ')[0],
            turn: 1 - seat,
            castling: position.castling,
            ep: position.ep,
            quiet: position.quiet,
            history: position.quiet ? [...state.history, key] : [key],
            last: { from, to },
            draw: offerDraw ? 'offered' : state.draw === 'offered' ? 'declined' : '',
        };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return {
        start, result, play, view, legalMoves, isCheck,
        // For the computer player, which needs to look at many positions quickly.
        positions: {
            positionOf, readKey, keyOf, findMoves, findLegalMoves, makeMove, undoMove,
            isInCheck, isTooFewPieces, fromOf, toOf, promotionOf,
        },
    };
})();
