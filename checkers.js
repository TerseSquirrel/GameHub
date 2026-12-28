(() => {
    'use strict';

    const Rules = globalThis.CheckersRules;
    const SIZE = 8;
    const HOP_MS = 170;

    const squaresEl = document.getElementById('squares');

    // ----- Computer player -----

    // How often the easy computer moves without thinking.
    const EASY_MISTAKES = 0.35;
    const EASY_DEPTH = 1;
    const HARD_DEPTH = 30;
    const THINK_MS = 450;
    // Rests this often so that the page can draw.
    const SLICE_MS = 30;

    const WIN = 100000;
    const MAN = 100;
    const KING = 150;

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const total = (list) => list.reduce((sum, value) => sum + value, 0);

    // What a piece is worth on each square, by the numbers the rules use.
    const WORTH = [0, 1, 2, 3, 4].map((piece) => Array.from({ length: 32 }, (_, square) => {
        if (!piece) {
            return 0;
        }
        const row = Rules.rowOf(square);
        const col = Rules.colOf(square);
        const middle = 7 - Math.abs(2 * row - 7) / 2 - Math.abs(2 * col - 7) / 2;
        if (Rules.isKing(piece)) {
            return KING + middle * 3;
        }
        const advanced = Rules.seatOf(piece) === 0 ? 7 - row : row;
        // Men on the back row keep the other player from getting kings.
        return MAN + middle * 2 + (advanced === 0 ? 14 : advanced * 3);
    }));

    // How far apart the two sides are, for chasing the last few pieces.
    function spread(pieces) {
        const [mine, theirs] = [0, 1].map((seat) => pieces.filter((piece) => piece.seat === seat));
        return total(mine.map((a) => Math.min(...theirs.map((b) => Math.max(
            Math.abs(Rules.rowOf(a.square) - Rules.rowOf(b.square)),
            Math.abs(Rules.colOf(a.square) - Rules.colOf(b.square)),
        )))));
    }

    // How good the board is for a seat.
    function evaluate(cells, seat) {
        let score = 0;
        let count = 0;
        for (let square = 0; square < cells.length; square++) {
            const piece = cells[square];
            if (piece) {
                count++;
                score += Rules.seatOf(piece) === 0 ? WORTH[piece][square] : -WORTH[piece][square];
            }
        }
        if (Math.abs(score) > MAN / 2) {
            // Whoever is ahead gains from trades, and from closing in at the end.
            let bonus = (24 - count) * 2;
            if (count <= 8) {
                bonus -= spread(cells.flatMap((piece, square) => (
                    piece ? [{ seat: Rules.seatOf(piece), square }] : []))) * 2;
            }
            score += score > 0 ? bonus : -bonus;
        }
        return seat === 0 ? score : -score;
    }

    function createSearch() {
        const known = new Map();
        const deadline = performance.now() + THINK_MS;
        let sliceEnd = 0;
        let nodes = 0;

        // How good the board is for the seat that moves next. Throws when its
        // slice of time is over.
        function rate(cells, seat, depth, low, high, ply) {
            if (++nodes % 256 === 0 && performance.now() > sliceEnd) {
                throw new RangeError('Out of time');
            }
            const moves = Rules.movesFor(cells, seat);
            if (!moves.length) {
                return ply - WIN;
            }
            // Never stops in the middle of a trade.
            if (depth <= 0 && !Rules.isJump(moves[0])) {
                return evaluate(cells, seat);
            }
            const key = Rules.keyOf(cells, seat);
            const old = known.get(key);
            if (old && old.depth >= depth && (old.kind === 0
                || (old.kind > 0 ? old.score >= high : old.score <= low))) {
                return old.score;
            }
            // Trying the best move from last time first saves a lot of work.
            if (old && old.best < moves.length) {
                moves.unshift(...moves.splice(old.best, 1));
            }
            let best = -Infinity;
            let bestMove = null;
            let floor = low;
            for (const move of moves) {
                const score = -rate(Rules.applyPath(cells, move), 1 - seat, depth - 1,
                    -high, -floor, ply + 1);
                if (score > best) {
                    best = score;
                    bestMove = move;
                }
                floor = Math.max(floor, score);
                if (floor >= high) {
                    break;
                }
            }
            // Wins depend on how far away they are, so they aren't kept.
            if (Math.abs(best) < WIN / 2) {
                const order = Rules.movesFor(cells, seat).findIndex(
                    (move) => String(move) === String(bestMove));
                known.set(key, {
                    depth, score: best, best: order, kind: best >= high ? 1 : best <= low ? -1 : 0,
                });
            }
            return best;
        }

        // The same, but rests between slices. What was learned so far makes it
        // quick to get back to the same point. Returns null once time is up.
        return async (...position) => {
            while (performance.now() < deadline) {
                try {
                    if (performance.now() > sliceEnd) {
                        await new Promise((resolve) => { setTimeout(resolve); });
                        sliceEnd = performance.now() + SLICE_MS;
                    }
                    return rate(...position);
                } catch (error) {
                    if (!(error instanceof RangeError)) {
                        throw error;
                    }
                }
            }
            return null;
        };
    }

    async function chooseMove({ cells, seen }, seat, level) {
        const moves = Rules.movesFor(cells, seat);
        if (moves.length === 1 || (level === 'easy' && Math.random() < EASY_MISTAKES)) {
            return pickOne(moves);
        }
        const rate = createSearch();
        // Shuffled so that equal moves aren't always played the same way.
        let choices = moves.map((move) => ({ move, order: Math.random() }))
            .sort((a, b) => a.order - b.order)
            .map(({ move }) => {
                const next = Rules.applyPath(cells, move);
                // Going back to an old position leads to a draw.
                return { move, next, isRepeat: seen.includes(Rules.keyOf(next, 1 - seat)) };
            });
        for (let depth = 1; depth <= (level === 'easy' ? EASY_DEPTH : HARD_DEPTH); depth++) {
            const scored = [];
            let best = -Infinity;
            for (const choice of choices) {
                const reply = choice.isRepeat ? 0
                    : await rate(choice.next, 1 - seat, depth - 1, -Infinity, -best, 1);
                if (reply === null) {
                    // Uses the last depth that was finished.
                    return choices[0].move;
                }
                scored.push({ ...choice, score: -reply });
                best = Math.max(best, -reply);
            }
            choices = scored.sort((a, b) => b.score - a.score);
            if (Math.abs(best) > WIN / 2) {
                break;
            }
        }
        return choices[0].move;
    }

    // ----- Board -----

    const PIECE = `<svg class="piece" viewBox="0 0 100 100" aria-hidden="true">
        <circle class="rim" cx="50" cy="50" r="38"/>
        <circle class="groove" cx="50" cy="50" r="28"/>
        <circle class="ring" cx="50" cy="50" r="43"/>`;
    const CROWN = '<path class="crown" d="M30 64 26 37 40 48 50 31 60 48 74 37 70 64Z"/>';

    let viewer = 0;
    let info = null;
    // The squares picked so far: a piece, then where it has jumped to.
    let path = [];
    // The path has been played, and is shown until the next state arrives.
    let isSent = false;
    let shownState = null;

    // Seat 1 sees the board turned around. This works both ways.
    const turned = (square) => (viewer === 0 ? square : 31 - square);

    const squareEls = [];
    for (let row = 0; row < SIZE; row++) {
        for (let col = 0; col < SIZE; col++) {
            const place = Rules.squareAt(row, col);
            const el = document.createElement(place < 0 ? 'div' : 'button');
            el.className = place < 0 ? 'light' : 'square';
            if (place >= 0) {
                el.type = 'button';
                el.addEventListener('click', () => tap(turned(place)));
                squareEls[place] = el;
            }
            squaresEl.append(el);
        }
    }

    // ----- Moving -----

    const legalMoves = () => (info.canPlay ? Rules.movesFor(info.view.cells, info.me) : []);

    const startsWith = (move, squares) => squares.every((square, i) => square === move[i]);

    function tap(square) {
        if (isSent) {
            return;
        }
        const moves = legalMoves();
        const going = path.length ? moves.filter((move) => startsWith(move, path)) : [];
        if (going.some((move) => move[path.length] === square)) {
            path = [...path, square];
            const isDone = going.some((move) => String(move) === String(path));
            versus.redraw();
            slide(path.slice(-2));
            if (isDone) {
                isSent = true;
                versus.play(path);
            }
            return;
        }
        // Tapping the piece again puts it back.
        const isSame = path[path.length - 1] === square;
        if (!isSame && moves.some((move) => move[0] === square)) {
            path = [square];
        } else if (isSame || path.length === 1) {
            path = [];
        }
        versus.redraw();
    }

    // Shows a piece moving along squares it has already been drawn at the end of.
    function slide(squares) {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return;
        }
        const end = turned(squares[squares.length - 1]);
        const frames = squares.map(turned).map((place) => ({
            transform: `translate(${(Rules.colOf(place) - Rules.colOf(end)) * 100}%, ${
                (Rules.rowOf(place) - Rules.rowOf(end)) * 100}%)`,
        }));
        squareEls[end].firstElementChild?.animate(frames, {
            duration: HOP_MS * (squares.length - 1), easing: 'ease-in-out',
        });
    }

    // ----- Drawing -----

    const colorOf = (view, piece) => Rules.sideName(view, Rules.seatOf(piece)).toLowerCase();

    function draw(next) {
        info = next;
        const { view } = info;
        viewer = info.viewer;
        const state = `${view.cells} ${view.turn} ${view.last} ${info.mode} ${info.isWaiting}`;
        const isNew = state !== shownState;
        const wasSeen = shownState !== null && isSent;
        const isFirst = shownState === null || !view.last;
        if (isNew || isSent || !info.canPlay) {
            path = [];
            isSent = false;
        }
        shownState = state;
        drawSquares();
        if (isNew && !wasSeen && !isFirst) {
            slide(view.last);
        }
    }

    function drawSquares() {
        const { view } = info;
        const moves = legalMoves();
        const going = path.length ? moves.filter((move) => startsWith(move, path)) : [];
        const targets = going.map((move) => move[path.length]);
        const cells = path.length > 1 ? Rules.applyPath(view.cells, path) : view.cells;
        const at = path[path.length - 1];
        squareEls.forEach((el, place) => {
            const square = turned(place);
            const piece = cells[square];
            const color = piece ? colorOf(view, piece) : '';
            const look = `${color} ${piece ? Rules.isKing(piece) : ''}`;
            if (el.dataset.look !== look) {
                el.dataset.look = look;
                el.innerHTML = piece ? `${PIECE}${Rules.isKing(piece) ? CROWN : ''}</svg>` : '';
            }
            const isMovable = path.length < 2 && moves.some((move) => move[0] === square);
            const isTarget = targets.includes(square);
            const isLast = path.length > 1 ? path.includes(square) : Boolean(view.last?.includes(square));
            const landed = path.length > 1 ? at : view.last?.[view.last.length - 1];
            el.classList.toggle('red', color === 'red');
            el.classList.toggle('white', color === 'white');
            el.classList.toggle('movable', isMovable);
            el.classList.toggle('picked', square === at);
            el.classList.toggle('target', isTarget);
            el.classList.toggle('last', isLast);
            el.classList.toggle('landed', square === landed);
            const notes = [
                piece ? `${color}${Rules.isKing(piece) ? ' king' : ''}` : 'empty',
                square === at ? 'picked' : isMovable ? 'can move' : '',
                isTarget ? 'can move here' : '',
                isLast ? 'last move' : '',
            ];
            el.setAttribute('aria-label', `Row ${Rules.rowOf(place) + 1}, column ${
                Rules.colOf(place) + 1}, ${notes.filter(Boolean).join(', ')}`);
        });
    }

    function note({ view, me, canPlay }) {
        if (!canPlay || !Rules.isJump(Rules.movesFor(view.cells, me)[0])) {
            return '';
        }
        return path.length > 1 ? 'Keep jumping.' : 'You must jump.';
    }

    squaresEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -2], ArrowRight: [0, 2], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const place = squareEls.indexOf(document.activeElement);
        if (!step || place < 0) {
            return;
        }
        event.preventDefault();
        // The dark squares of the next row are one column over.
        const row = Rules.rowOf(place) + step[0];
        const shift = step[0] ? (Rules.rowOf(place) % 2 ? 1 : -1) : step[1];
        squareEls[Rules.squareAt(row, Rules.colOf(place) + shift)]?.focus();
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;

    function isValidState({ cells, starter, turn, quiet, seen, last }) {
        const isSquare = (value) => Number.isInteger(value) && value >= 0 && value < 32;
        return cells.length === 32 && cells.every((piece) => [0, 1, 2, 3, 4].includes(piece))
            && isSeat(starter) && isSeat(turn) && Number.isInteger(quiet)
            && seen.length > 0 && seen.every((key) => typeof key === 'string')
            && (last === null || (last.length > 1 && last.every(isSquare)));
    }

    function hear(before, { view, viewer, mode }) {
        const countOf = ({ cells }) => cells.filter(Boolean).length;
        const kingsOf = ({ cells }) => cells.filter(Rules.isKing).length;
        if (countOf(view) < countOf(before.view)) {
            const isMine = mode !== 'local' && before.view.turn !== viewer;
            (isMine ? Sound.lost : Sound.capture)();
        } else {
            Sound.place();
        }
        if (kingsOf(view) > kingsOf(before.view)) {
            Sound.good();
        }
    }

    const versus = Versus.createGame({
        name: 'checkers',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName: Rules.sideName,
        note,
        isLong: ({ view }) => view.last !== null,
    });
})();
