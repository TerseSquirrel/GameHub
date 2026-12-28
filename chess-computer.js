// The computer player for Chess. chess.js runs this in a worker, so thinking
// doesn't freeze the page. Where a worker isn't allowed, the page loads it as an
// ordinary script and it thinks in short slices instead.
//
// The version of chess-rules.js below has to be raised along with the one in
// chess.html, and the version of this file is in chess.js.
if (typeof importScripts === 'function') {
    importScripts('chess-rules.js?v=1');
}

globalThis.ChessComputer = (() => {
    'use strict';

    const {
        positionOf, readKey, findMoves, findLegalMoves, makeMove, undoMove, isInCheck,
        isTooFewPieces, fromOf, toOf, promotionOf,
    } = globalThis.ChessRules.positions;

    // depth   how many moves ahead to look, always following captures further
    // ms      the longest to think
    // noise   how much each move's score is off by, in hundredths of a pawn
    // slips   how often it plays any move at all
    const LEVELS = {
        easy: { depth: 1, ms: 800, noise: 150, slips: 0.35 },
        medium: { depth: 2, ms: 800, noise: 50, slips: 0 },
        hard: { depth: 40, ms: 800, noise: 0, slips: 0 },
    };
    // Looking one move further takes a few times longer than the last one did, so
    // it isn't worth starting after this much of the time.
    const START_BY = 0.6;
    const SLICE_MS = 40;
    const NODES_PER_CLOCK = 512;

    const [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING] = [1, 2, 3, 4, 5, 6];
    const INFINITE = 100000;
    // Checkmate, less the moves it takes to get there.
    const MATE = 90000;
    const IS_MATE = MATE - 1000;
    const MAX_PLY = 60;
    const QUIET_LIMIT = 100;

    // ----- How good a position is -----
    // Scores are in hundredths of a pawn. Each piece has a value in the middle of
    // the game and another near the end, and the two are mixed as pieces go.

    const MIDDLE_VALUES = [0, 100, 320, 330, 500, 950, 0];
    const END_VALUES = [0, 120, 300, 330, 530, 950, 0];
    const PHASES = [0, 0, 1, 1, 2, 4, 0];
    const FULL_PHASE = 24;
    // By how many rows the pawn has gone.
    const PASSED = [0, 5, 10, 25, 50, 90, 0];
    // The computer's taste changes a little each time, so games differ.
    const TASTE = 6;

    // How far a square is towards the middle, from 0 in a corner to 6.
    const CENTER = Array.from({ length: 64 },
        (_, square) => 7 - Math.abs((square >> 3) - 3.5) - Math.abs((square & 7) - 3.5));

    // What a square adds for a white piece on it. Row 7 is White's own back row.
    const MIDDLE_PLACES = {
        [PAWN](row, col) {
            const isCenter = col === 3 || col === 4;
            const gone = 6 - row;
            return (col > 4 ? -5 : 4) * gone
                + (isCenter && gone >= 2 ? 22 : isCenter && gone === 0 ? -15 : 0);
        },
        [KNIGHT]: (row, col, center) => center * 7 - 22 - (row === 7 ? 10 : 0),
        [BISHOP]: (row, col, center) => center * 4 - 12 - (row === 7 ? 12 : 0),
        [ROOK]: (row, col) => (row === 1 ? 20 : row === 7 ? 10 - 3 * Math.abs(col - 3.5) : 0),
        [QUEEN]: (row, col, center) => center * 2 - 6,
        [KING]: (row, col) => (row === 7 ? [10, 25, 30, 0, 0, -5, 35, 20][col] : -20 * (7 - row)),
    };
    const END_PLACES = {
        ...MIDDLE_PLACES,
        [PAWN]: (row) => 12 * (6 - row),
        [ROOK]: (row) => (row === 1 ? 15 : 0),
        [QUEEN]: (row, col, center) => center * 4 - 12,
        [KING]: (row, col, center) => center * 8 - 24,
    };

    const middleTables = [];
    const endTables = [];

    function chooseTaste() {
        for (let kind = PAWN; kind <= KING; kind++) {
            middleTables[kind] = new Int16Array(64);
            endTables[kind] = new Int16Array(64);
            for (let square = 0; square < 64; square++) {
                const place = [square >> 3, square & 7, CENTER[square]];
                const taste = Math.random() * TASTE - TASTE / 2;
                middleTables[kind][square] = MIDDLE_VALUES[kind]
                    + MIDDLE_PLACES[kind](...place) + taste;
                endTables[kind][square] = END_VALUES[kind] + END_PLACES[kind](...place) + taste;
            }
        }
    }

    // For each side and column, how many pawns there are and the row of the one
    // nearest its own back row. A column of padding each side saves checks.
    const pawnCounts = { 1: new Int8Array(10), [-1]: new Int8Array(10) };
    const pawnRows = { 1: new Int8Array(10), [-1]: new Int8Array(10) };

    // How good the position is for whoever moves next.
    function rate({ cells, side }) {
        let middle = 0;
        let end = 0;
        let phase = 0;
        const bishops = { 1: 0, [-1]: 0 };
        let hasHeavy = false;
        const kings = { 1: 0, [-1]: 0 };
        for (const owner of [1, -1]) {
            pawnCounts[owner].fill(0);
            pawnRows[owner].fill(owner === 1 ? -1 : 8);
        }
        for (let square = 0; square < 64; square++) {
            const piece = cells[square];
            if (!piece) {
                continue;
            }
            const owner = piece > 0 ? 1 : -1;
            const kind = piece * owner;
            const place = owner === 1 ? square : square ^ 56;
            middle += owner * middleTables[kind][place];
            end += owner * endTables[kind][place];
            phase += PHASES[kind];
            if (kind === PAWN) {
                const col = (square & 7) + 1;
                const row = square >> 3;
                pawnCounts[owner][col]++;
                pawnRows[owner][col] = owner === 1 ? Math.max(pawnRows[1][col], row)
                    : Math.min(pawnRows[-1][col], row);
                hasHeavy = true;
            } else if (kind === BISHOP) {
                bishops[owner]++;
            } else if (kind === KING) {
                kings[owner] = square;
            } else if (kind >= ROOK) {
                hasHeavy = true;
            }
        }
        if (!hasHeavy && isTooFewPieces(cells)) {
            return 0;
        }
        // Two bishops cover both colors.
        const pairs = 30 * ((bishops[1] > 1) - (bishops[-1] > 1));
        middle += pairs;
        end += pairs;
        for (let square = 0; square < 64; square++) {
            const owner = cells[square] > 0 ? 1 : -1;
            const kind = cells[square] * owner;
            if (kind === PAWN) {
                const score = owner * ratePawn(square, owner);
                middle += score;
                end += 1.5 * score;
            } else if (kind === ROOK && !pawnCounts[owner][(square & 7) + 1]) {
                middle += owner * (pawnCounts[-owner][(square & 7) + 1] ? 10 : 20);
            }
        }
        middle += rateShelter(kings[1], 1) - rateShelter(kings[-1], -1);
        end += rateChase(kings, end);
        const share = Math.min(phase, FULL_PHASE) / FULL_PHASE;
        return Math.round(side * (middle * share + end * (1 - share))) + 8;
    }

    function ratePawn(square, owner) {
        const row = square >> 3;
        const col = (square & 7) + 1;
        const mine = pawnCounts[owner];
        let score = 0;
        if (mine[col] > 1) {
            score -= 8;
        }
        if (!mine[col - 1] && !mine[col + 1]) {
            score -= 12;
        }
        // Passed means no enemy pawn can stop or take it.
        const theirs = pawnRows[-owner];
        const isPassed = owner === 1
            ? theirs[col] >= row && theirs[col - 1] >= row && theirs[col + 1] >= row
            : theirs[col] <= row && theirs[col - 1] <= row && theirs[col + 1] <= row;
        return isPassed ? score + PASSED[owner === 1 ? 6 - row : row - 1] : score;
    }

    // Pawns in front of the king.
    function rateShelter(king, owner) {
        const col = (king & 7) + 1;
        let score = 0;
        for (let near = Math.max(1, col - 1); near <= Math.min(8, col + 1); near++) {
            score -= pawnCounts[owner][near] ? 0 : 15;
        }
        return score;
    }

    // Winning with few pieces means pushing the other king to the edge.
    function rateChase(kings, end) {
        const winner = end > 0 ? 1 : -1;
        if (Math.abs(end) < 350 || pawnCounts[-winner].some(Boolean)) {
            return 0;
        }
        const apart = Math.abs((kings[1] >> 3) - (kings[-1] >> 3))
            + Math.abs((kings[1] & 7) - (kings[-1] & 7));
        return winner * (10 * (6 - CENTER[kings[-winner]]) + 5 * (14 - apart));
    }

    // ----- Remembering positions -----
    // Each position is boiled down to two numbers. The first picks its place in the
    // table and the second checks that it is the same one.

    const TABLE_SIZE = 1 << 18;
    const tableChecks = new Int32Array(TABLE_SIZE);
    const tableMoves = new Int32Array(TABLE_SIZE);
    const tableScores = new Int32Array(TABLE_SIZE);
    const tableDepths = new Int8Array(TABLE_SIZE);
    const tableKinds = new Uint8Array(TABLE_SIZE);
    const [EXACT, AT_LEAST, AT_MOST] = [1, 2, 3];

    const randomInts = (length) => Int32Array.from({ length }, () => Math.random() * 2 ** 32);
    const PIECE_CODES = [randomInts(13 * 64), randomInts(13 * 64)];
    const CASTLE_CODES = [randomInts(16), randomInts(16)];
    const EP_CODES = [randomInts(65), randomInts(65)];
    const SIDE_CODES = randomInts(2);

    function codeOf({ cells, side, castling, ep }, which) {
        const pieces = PIECE_CODES[which];
        let code = CASTLE_CODES[which][castling] ^ EP_CODES[which][ep + 1];
        for (let square = 0; square < 64; square++) {
            if (cells[square]) {
                code ^= pieces[(cells[square] + 6) * 64 + square];
            }
        }
        return side === 1 ? code : code ^ SIDE_CODES[which];
    }

    // ----- Searching -----

    let position = null;
    let nodes = 0;
    let deadline = 0;
    let isStopped = false;
    // The codes of the positions so far in the game and then in the search.
    const path = [];
    // Quiet moves that turned out well, which are worth trying early elsewhere.
    const killers = Array.from({ length: MAX_PLY + 2 }, () => [0, 0]);
    const history = new Int32Array(13 * 64);

    function isOutOfTime() {
        if (++nodes % NODES_PER_CLOCK === 0 && performance.now() > deadline) {
            isStopped = true;
        }
        return isStopped;
    }

    const historyAt = (move) => (position.cells[fromOf(move)] + 6) * 64 + toOf(move);

    // The likeliest moves first, since finding a good one early skips the rest.
    function sortMoves(moves, first, ply) {
        const { cells } = position;
        const scores = moves.map((move) => {
            const captured = Math.abs(cells[toOf(move)]);
            if (move === first) {
                return 1e9;
            }
            if (captured || promotionOf(move)) {
                return 1e8 + (captured + promotionOf(move)) * 10 - Math.abs(cells[fromOf(move)]);
            }
            const killer = killers[ply].indexOf(move);
            return killer >= 0 ? 1e7 - killer : history[historyAt(move)];
        });
        // Sorting in place is quicker than sorting pairs for such short lists.
        for (let i = 1; i < moves.length; i++) {
            const move = moves[i];
            const score = scores[i];
            let j = i - 1;
            for (; j >= 0 && scores[j] < score; j--) {
                moves[j + 1] = moves[j];
                scores[j + 1] = scores[j];
            }
            moves[j + 1] = move;
            scores[j + 1] = score;
        }
        return moves;
    }

    // Follows captures until things settle, so that it doesn't stop halfway
    // through a trade.
    function settle(alpha, beta, ply) {
        if (isOutOfTime()) {
            return 0;
        }
        const now = rate(position);
        if (now >= beta || ply >= MAX_PLY) {
            return now;
        }
        let best = now;
        const { side, cells } = position;
        for (const move of sortMoves(findMoves(position, true), 0, ply)) {
            const gain = END_VALUES[Math.abs(cells[toOf(move)])] + (promotionOf(move) ? 900 : 0);
            // Even winning this piece wouldn't be enough.
            if (now + gain + 200 < alpha) {
                continue;
            }
            const undo = makeMove(position, move);
            if (isInCheck(position, side)) {
                undoMove(position, undo);
                continue;
            }
            const score = -settle(-beta, -Math.max(alpha, best), ply + 1);
            undoMove(position, undo);
            if (score > best) {
                best = score;
                if (best >= beta) {
                    break;
                }
            }
        }
        return best;
    }

    function isRepeat(code) {
        const oldest = Math.max(0, path.length - position.quiet);
        for (let i = path.length - 2; i >= oldest; i -= 2) {
            if (path[i] === code) {
                return true;
            }
        }
        return false;
    }

    const hasPieces = ({ cells, side }) => cells.some(
        (piece) => piece * side >= KNIGHT && piece * side <= QUEEN,
    );

    // How good the position is for whoever moves next, if both sides play well.
    // Only the exact score between alpha and beta matters.
    function search(depth, alpha, beta, ply, canPass = true) {
        if (isOutOfTime()) {
            return 0;
        }
        const code = codeOf(position, 0);
        if (position.quiet >= QUIET_LIMIT || isRepeat(code)) {
            return 0;
        }
        const { side } = position;
        const inCheck = isInCheck(position, side);
        const left = inCheck ? depth + 1 : depth;
        if (left <= 0 || ply >= MAX_PLY) {
            return settle(alpha, beta, ply);
        }

        const index = code & (TABLE_SIZE - 1);
        const check = codeOf(position, 1);
        const isKnown = tableKinds[index] && tableChecks[index] === check;
        if (isKnown && tableDepths[index] >= left) {
            const score = fromTable(tableScores[index], ply);
            const kind = tableKinds[index];
            if (kind === EXACT || (kind === AT_LEAST && score >= beta)
                || (kind === AT_MOST && score <= alpha)) {
                return score;
            }
        }

        path.push(code);
        // If passing would still be good enough, moving surely is.
        if (canPass && !inCheck && left >= 3 && beta < IS_MATE && hasPieces(position)
            && rate(position) >= beta) {
            const { ep, quiet } = position;
            position.side = -side;
            position.ep = -1;
            position.quiet = 0;
            const score = -search(left - 3, -beta, -beta + 1, ply + 1, false);
            position.side = side;
            position.ep = ep;
            position.quiet = quiet;
            if (score >= beta || isStopped) {
                path.pop();
                return Math.min(score, IS_MATE);
            }
        }

        let best = -INFINITE;
        let bestMove = 0;
        let floor = alpha;
        let count = 0;
        const moves = sortMoves(findMoves(position), isKnown ? tableMoves[index] : 0, ply);
        for (const move of moves) {
            const isBig = position.cells[toOf(move)] !== 0 || promotionOf(move) !== 0;
            const undo = makeMove(position, move);
            if (isInCheck(position, side)) {
                undoMove(position, undo);
                continue;
            }
            count++;
            let score;
            if (count === 1) {
                score = -search(left - 1, -beta, -floor, ply + 1);
            } else {
                // Expect later moves to be worse, and look again if one isn't.
                const less = left >= 3 && count > 4 && !isBig && !inCheck ? (count > 12 ? 2 : 1) : 0;
                score = -search(left - 1 - less, -floor - 1, -floor, ply + 1);
                if (score > floor && less) {
                    score = -search(left - 1, -floor - 1, -floor, ply + 1);
                }
                if (score > floor && score < beta) {
                    score = -search(left - 1, -beta, -floor, ply + 1);
                }
            }
            undoMove(position, undo);
            if (isStopped) {
                path.pop();
                return 0;
            }
            if (score > best) {
                best = score;
                bestMove = move;
                floor = Math.max(floor, score);
            }
            if (best >= beta) {
                if (!isBig) {
                    if (killers[ply][0] !== move) {
                        killers[ply] = [move, killers[ply][0]];
                    }
                    history[historyAt(move)] += left * left;
                }
                break;
            }
        }
        path.pop();
        if (!count) {
            return inCheck ? ply - MATE : 0;
        }
        tableChecks[index] = check;
        tableMoves[index] = bestMove;
        tableScores[index] = toTable(best, ply);
        tableDepths[index] = left;
        tableKinds[index] = best >= beta ? AT_LEAST : best > alpha ? EXACT : AT_MOST;
        return best;
    }

    // Checkmates are counted from the position in the table, not from the present.
    const toTable = (score, ply) => (score > IS_MATE ? score + ply
        : score < -IS_MATE ? score - ply : score);
    const fromTable = (score, ply) => (score > IS_MATE ? score - ply
        : score < -IS_MATE ? score + ply : score);

    // ----- Choosing a move -----

    // Yields between slices, and returns the best { move, score }.
    function* findBest(state, { depth, ms, noise }, sliceMs) {
        position = positionOf(state);
        path.length = 0;
        path.push(...state.history.slice(0, -1).map((key) => codeOf(readKey(key), 0)));
        tableKinds.fill(0);
        history.fill(0);
        killers.forEach((pair) => pair.fill(0));
        chooseTaste();

        const started = performance.now();
        const code = codeOf(position, 0);
        let moves = sortMoves(findLegalMoves(position), 0, 0);
        let found = { move: moves[0], score: 0 };
        isStopped = false;
        for (let ahead = 1; ahead <= depth; ahead++) {
            let best = { move: 0, score: -INFINITE };
            for (const move of moves) {
                deadline = Math.min(started + ms, performance.now() + sliceMs);
                // With noise, every move needs its real score.
                const alpha = noise ? -INFINITE : best.score;
                path.push(code);
                const undo = makeMove(position, move);
                // A quick look is enough to pass over a move that isn't better.
                let score = alpha === -INFINITE ? INFINITE
                    : -search(ahead - 1, -alpha - 1, -alpha, 1);
                if (score > alpha && !isStopped) {
                    score = -search(ahead - 1, -INFINITE, -alpha, 1)
                        + Math.round((Math.random() * 2 - 1) * noise);
                }
                undoMove(position, undo);
                path.pop();
                if (isStopped) {
                    break;
                }
                if (score > best.score) {
                    best = { move, score };
                }
                yield;
            }
            // The last best move is looked at first, so half a turn still helps.
            if (best.move) {
                found = best;
                moves = [best.move, ...moves.filter((move) => move !== best.move)];
            }
            const isDecided = moves.length === 1 || Math.abs(found.score) > IS_MATE;
            if (isStopped || isDecided || performance.now() - started > ms * START_BY) {
                break;
            }
        }
        return found;
    }

    // Takes a draw when it is behind, or when nothing is happening.
    function* wantsDraw(state, sliceMs) {
        const { score } = yield* findBest(state, { depth: 4, ms: 400, noise: 0 }, sliceMs);
        return score < -60 || (score < 20 && state.quiet > 30);
    }

    function* think(state, level, sliceMs = INFINITE) {
        const settings = LEVELS[level];
        if (state.draw === 'offered' && (yield* wantsDraw(state, sliceMs))) {
            return 'accept-draw';
        }
        let move;
        if (Math.random() < settings.slips) {
            const moves = findLegalMoves(positionOf(state));
            move = moves[Math.floor(Math.random() * moves.length)];
        } else {
            ({ move } = yield* findBest(state, settings, sliceMs));
        }
        const promotion = [undefined, undefined, 'n', 'b', 'r', 'q'][promotionOf(move)];
        return { from: fromOf(move), to: toOf(move), ...(promotion && { promotion }) };
    }

    // All at once, for the worker.
    function chooseMove(state, level) {
        const steps = think(state, level);
        let step = steps.next();
        while (!step.done) {
            step = steps.next();
        }
        return step.value;
    }

    // A little at a time, for the page. isCancelled stops an old game's thinking
    // from getting mixed up with a new one's.
    async function chooseMoveSlowly(state, level, isCancelled) {
        const steps = think(state, level, SLICE_MS);
        let resumed = performance.now();
        let step = steps.next();
        while (!step.done && !isCancelled()) {
            if (performance.now() - resumed > SLICE_MS / 2) {
                await new Promise((resolve) => {
                    setTimeout(resolve);
                });
                resumed = performance.now();
                if (isCancelled()) {
                    break;
                }
            }
            step = steps.next();
        }
        return step.value;
    }

    return { chooseMove, chooseMoveSlowly };
})();

if (typeof importScripts === 'function') {
    addEventListener('message', ({ data: { id, state, level } }) => {
        postMessage({ id, move: globalThis.ChessComputer.chooseMove(state, level) });
    });
}
