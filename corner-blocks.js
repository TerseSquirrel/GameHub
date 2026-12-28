(() => {
    'use strict';

    const Rules = globalThis.CornerBlocksRules;
    const { PIECES, SHAPES } = Rules;

    const byId = (id) => document.getElementById(id);
    const fieldEl = byId('field');
    const trayEl = byId('tray');
    const actionsEl = byId('actions');
    const helpEl = byId('help');
    const placeEl = byId('place-piece');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // ----- Computer player -----

    // What the hard computer looks for in a move. It wants to use large pieces,
    // open new corners for itself, close the others' and head for the middle.
    const WEIGHTS = {
        size: 3, open: 1.2, close: 1.3, middle: 0.5, luck: 0.6,
    };
    // How many of the best ones it then looks at more closely, and how much it
    // cares about how many moves that would leave it and take from the others.
    const FINALISTS = 14;
    const FREEDOM = 9;
    // Lets the page do something else after working for this long.
    const REST_MS = 12;

    function listMoves(state, seat) {
        const moves = new Map();
        Rules.eachMove(Rules.mapFor(state, seat), state.left[seat], (move) => {
            moves.set(`${move.piece} ${move.turn} ${move.row} ${move.col}`, move);
            return false;
        });
        return [...moves.values()];
    }

    // How many places there are for a player's pieces. Large ones count for more.
    function countFreedom(state, seat) {
        let total = 0;
        Rules.eachMove(Rules.mapFor(state, seat), state.left[seat], ({ piece }) => {
            total += Rules.sizeOf(piece);
            return false;
        });
        return total;
    }

    async function chooseMove(view, seat, level) {
        const moves = listMoves(view, seat);
        if (level === 'easy' || moves.length === 1) {
            return pickOne(moves);
        }
        let rested = performance.now();
        const rest = async () => {
            if (performance.now() - rested > REST_MS) {
                await new Promise((resolve) => {
                    setTimeout(resolve);
                });
                rested = performance.now();
            }
        };
        const rivals = view.out.map((_, i) => i)
            .filter((i) => i !== seat && !view.out[i] && !view.done[i]);
        const spots = rivals.map((rival) => new Set(
            Rules.spotsFor(view, rival).map(([row, col]) => row * view.size + col)));
        const before = Rules.spotsFor(view, seat).length;
        const middle = (view.size - 1) / 2;
        const rated = [];
        for (const move of moves) {
            const squares = SHAPES[move.piece][move.turn]
                .map(([row, col]) => (row + move.row) * view.size + col + move.col);
            const next = cover(view, seat, move, squares);
            const closed = spots.reduce((sum, set) => sum + squares.filter((s) => set.has(s)).length, 0);
            const distance = Math.min(...squares.map((square) => Math.max(
                Math.abs(Math.floor(square / view.size) - middle), Math.abs(square % view.size - middle))));
            rated.push({
                move,
                next,
                score: WEIGHTS.size * squares.length + WEIGHTS.close * closed
                    + WEIGHTS.open * (Rules.spotsFor(next, seat).length - before)
                    - WEIGHTS.middle * distance + WEIGHTS.luck * Math.random(),
            });
            await rest();
        }
        rated.sort((a, b) => b.score - a.score);
        const finalists = rated.slice(0, FINALISTS);
        const had = rivals.map((rival) => Math.max(1, countFreedom(view, rival)));
        const mine = Math.max(1, countFreedom(view, seat));
        for (const finalist of finalists) {
            finalist.score += FREEDOM * Math.min(2, countFreedom(finalist.next, seat) / mine);
            for (let i = 0; i < rivals.length; i++) {
                finalist.score -= (FREEDOM * countFreedom(finalist.next, rivals[i]))
                    / had[i] / rivals.length;
                await rest();
            }
        }
        return finalists.reduce((best, other) => (other.score > best.score ? other : best)).move;
    }

    // The board after a move, without working out who is next.
    function cover(state, seat, { piece }, squares) {
        const board = [...state.board];
        squares.forEach((square) => {
            board[square] = String(seat);
        });
        return {
            ...state,
            board: board.join(''),
            left: state.left.map((pieces, i) => (
                i === seat ? pieces.filter((other) => other !== piece) : pieces)),
        };
    }

    // ----- Page state -----

    let info = null;
    let area = null;
    // The chosen piece: { piece, turn, row, col, fits }.
    let draft = null;
    // Which way round each piece was left.
    let turns = PIECES.map(() => 0);
    // Where the last piece was, to start the next one near it.
    let lastCenter = null;
    let drag = null;
    let boardKey = '';
    let trayKey = '';

    const myPieces = () => info.view.left[info.viewer];
    const canPlan = () => !info.isWaiting && !info.result && !info.view.done[info.viewer];

    // ----- Placing a piece -----

    const boundsOf = (shape) => ({
        rows: Math.max(...shape.map(([row]) => row)) + 1,
        cols: Math.max(...shape.map(([, col]) => col)) + 1,
    });

    // Pieces jump to a place they fit if it is this close.
    const SNAP = 2.3;

    // Puts a piece around a point, or in the nearest place within reach that
    // follows the rules.
    function putAt(piece, turn, [centerRow, centerCol], reach) {
        const shape = SHAPES[piece][turn];
        const { rows, cols } = boundsOf(shape);
        const top = centerRow - rows / 2;
        const left = centerCol - cols / 2;
        let best = null;
        for (let row = 0; row <= info.view.size - rows; row++) {
            for (let col = 0; col <= info.view.size - cols; col++) {
                const distance = Math.hypot(row - top, col - left);
                if (distance <= reach && (!best || distance < best.distance)
                    && Rules.fits(area, shape, row, col)) {
                    best = { row, col, distance };
                }
            }
        }
        const clamp = (value, most) => Math.min(Math.max(Math.round(value), 0), most);
        return {
            piece,
            turn,
            row: best ? best.row : clamp(top, info.view.size - rows),
            col: best ? best.col : clamp(left, info.view.size - cols),
            fits: Boolean(best),
        };
    }

    function centerOf({ piece, turn, row, col }) {
        const { rows, cols } = boundsOf(SHAPES[piece][turn]);
        return [row + rows / 2, col + cols / 2];
    }

    // Starts near the last piece, turned another way if that is the only way in.
    function pickPiece(piece) {
        if (draft?.piece === piece) {
            draft = null;
            party.redraw();
            return;
        }
        const middle = info.view.size / 2;
        const spots = Rules.spotsFor(info.view, info.viewer);
        const near = lastCenter || spots.map(([row, col]) => [row + 0.5, col + 0.5])
            .sort((a, b) => Math.hypot(a[0] - middle, a[1] - middle)
                - Math.hypot(b[0] - middle, b[1] - middle))[0] || [middle, middle];
        const ways = [turns[piece], ...Rules.WAYS[piece]];
        const drafts = ways.map((turn) => putAt(piece, turn, near, Infinity));
        draft = drafts.find(({ fits }) => fits) || drafts[0];
        turns[piece] = draft.turn;
        party.redraw();
    }

    function turnDraft(turn) {
        if (draft) {
            draft = putAt(draft.piece, turn, centerOf(draft), SNAP + 1);
            turns[draft.piece] = turn;
            party.redraw();
        }
    }

    const HALF = 4;
    const nextTurn = (turn) => (turn < HALF ? (turn + 1) % HALF : HALF + ((turn + 1) % HALF));
    // Flips left to right, whichever way it is turned.
    const flipTurn = (turn) => {
        const side = turn < HALF ? HALF : 0;
        return side + ((HALF - (turn % HALF)) % HALF);
    };

    function place() {
        if (draft?.fits && info.canPlay) {
            const {
                piece, turn, row, col,
            } = draft;
            lastCenter = centerOf(draft);
            draft = null;
            party.play({ piece, turn, row, col });
        }
    }

    // ----- Pictures -----

    // One unit to a square. Each player's squares have a mark as well as a color.
    const drawSquare = (row, col) => `M${col + 0.05} ${row + 0.05}h.9v.9h-.9Z`;
    const MARKS = [
        (row, col) => `M${col + 0.5} ${row + 0.5}h.01`,
        (row, col) => `M${col + 0.32} ${row + 0.32}l.36 .36m0-.36l-.36 .36`,
        (row, col) => `M${col + 0.28} ${row + 0.5}h.44`,
        (row, col) => `M${col + 0.32} ${row + 0.32}h.36v.36h-.36Z`,
    ];

    const drawSquares = (squares, seat, className = '') => `<g class="seat${seat} ${className}">
        <path class="block" d="${squares.map(([row, col]) => drawSquare(row, col)).join('')}"/>
        <path class="mark" d="${squares.map(([row, col]) => MARKS[seat](row, col)).join('')}"/></g>`;

    // A line around a group of squares.
    function outline(squares) {
        const inside = new Set(squares.map(String));
        const has = (row, col) => inside.has(`${row},${col}`);
        return squares.map(([row, col]) => [
            has(row - 1, col) ? '' : `M${col} ${row}h1`,
            has(row + 1, col) ? '' : `M${col} ${row + 1}h1`,
            has(row, col - 1) ? '' : `M${col} ${row}v1`,
            has(row, col + 1) ? '' : `M${col + 1} ${row}v1`,
        ].join('')).join('');
    }

    function drawBoard() {
        const {
            view, viewer, count, canPlay, result,
        } = info;
        const { size, board, last } = view;
        const key = JSON.stringify([board, view.out, size, viewer, canPlay, info.mode, count]);
        if (key === boardKey) {
            return;
        }
        boardKey = key;
        const toPair = (square) => [Math.floor(square / size), square % size];
        const lines = Array.from({ length: size - 1 }, (_, i) => `M0 ${i + 1}H${size}M${i + 1} 0V${size}`);
        const seats = Array.from({ length: count }, (_, seat) => seat);
        const blocks = seats.map((seat) => drawSquares(
            [...board].flatMap((mark, square) => (mark === String(seat) ? [toPair(square)] : [])), seat));
        const starts = seats.filter((seat) => !board.includes(String(seat)) && !view.out[seat])
            .map((seat) => drawSquares(Rules.spotsFor(view, seat), seat, 'start'));
        const latest = seats.filter((seat) => last[seat] && seat !== viewer && !result)
            .map((seat) => `<path class="latest" d="${outline(last[seat].map(toPair))}"/>`);
        const spots = canPlay && board.includes(String(viewer)) ? area.spots.map(([row, col]) => (
            `<circle class="spot seat${viewer}" cx="${col + 0.5}" cy="${row + 0.5}" r="0.24"/>`)) : [];
        fieldEl.innerHTML = `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
            <path class="grid" d="${lines.join('')}"/>${starts.join('')}${blocks.join('')}${
            latest.join('')}${spots.join('')}<g id="draft"></g></svg>`;
    }

    function drawDraft() {
        const el = byId('draft');
        if (!draft) {
            el.innerHTML = '';
        } else {
            const squares = SHAPES[draft.piece][draft.turn]
                .map(([row, col]) => [row + draft.row, col + draft.col]);
            el.innerHTML = `${drawSquares(squares, info.viewer, draft.fits ? 'draft' : 'draft bad')}
                <path class="draft-line${draft.fits ? '' : ' bad'}" d="${outline(squares)}"/>`;
        }
        placeEl.disabled = !draft?.fits || !info.canPlay;
        const what = draft ? `${PIECES[draft.piece].name} at row ${draft.row + 1}, column ${draft.col + 1}, ${
            draft.fits ? 'fits' : 'doesn\'t fit'}` : 'no piece chosen';
        fieldEl.setAttribute('aria-label', `Board, ${what}. Arrow keys move the piece, `
            + 'R turns it, F flips it and Enter places it.');
    }

    function drawTray() {
        const pieces = canPlan() ? [...myPieces()].reverse() : [];
        const fitting = pieces.filter(
            (piece) => Rules.eachMove(area, [piece], () => true));
        const key = JSON.stringify([pieces, fitting, turns, draft?.piece, info.viewer]);
        if (key === trayKey) {
            return;
        }
        trayKey = key;
        const focused = document.activeElement?.dataset?.piece;
        trayEl.replaceChildren(...pieces.map((piece) => {
            const shape = SHAPES[piece][turns[piece]];
            const { rows, cols } = boundsOf(shape);
            const canFit = fitting.includes(piece);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'piece';
            button.dataset.piece = piece;
            button.classList.toggle('picked', draft?.piece === piece);
            button.classList.toggle('stuck', !canFit);
            button.setAttribute('aria-pressed', draft?.piece === piece);
            button.setAttribute('aria-label', `${PIECES[piece].name}${canFit ? '' : ', no room'}`);
            // Five squares across, so every piece is to the same scale.
            button.innerHTML = `<svg viewBox="${(cols - 5) / 2} ${(rows - 5) / 2} 5 5" aria-hidden="true">${
                drawSquares(shape, info.viewer)}</svg>`;
            button.addEventListener('click', () => pickPiece(piece));
            return button;
        }));
        if (focused) {
            trayEl.querySelector(`[data-piece="${focused}"]`)?.focus();
        }
    }

    function draw(next) {
        const isNewSeat = info?.viewer !== next.viewer || info.count !== next.count
            || info.mode !== next.mode;
        info = next;
        area = Rules.mapFor(info.view, info.viewer);
        if (isNewSeat || info.view.last.every((squares) => !squares)) {
            turns = isNewSeat ? PIECES.map(() => 0) : turns;
            lastCenter = null;
        }
        if (isNewSeat || !canPlan() || !myPieces().includes(draft?.piece)) {
            draft = null;
        }
        if (draft && !drag) {
            // Someone may have just used the space.
            draft.fits = Rules.fits(area, SHAPES[draft.piece][draft.turn], draft.row, draft.col);
        }
        actionsEl.hidden = !draft;
        helpEl.hidden = Boolean(draft);
        fieldEl.classList.toggle('active', Boolean(draft));
        drawBoard();
        drawDraft();
        drawTray();
    }

    // ----- Words -----

    function describe({ view, result, names, viewer }) {
        if (result) {
            return undefined;
        }
        const name = names[view.turn];
        const turn = name === 'You' ? 'Your turn.' : `${name}'s turn.`;
        return view.done[viewer] ? `You have no moves left. ${turn}` : turn;
    }

    function note({ view, canPlay, viewer }) {
        const hasStarted = Boolean(view.last[viewer]);
        if (draft && !draft.fits) {
            return hasStarted ? 'Touch corners, not sides.' : 'Cover your corner first.';
        }
        return canPlay && !hasStarted ? 'Start in your corner.' : '';
    }

    // ----- Input -----

    const DRAG_START = 6;

    // The board position under a pointer, in squares.
    function pointAt(event) {
        const box = fieldEl.getBoundingClientRect();
        return [(event.clientY - box.top) * info.view.size / box.height,
            (event.clientX - box.left) * info.view.size / box.width];
    }

    // A tap brings the piece there. A drag moves it by the same distance, so it
    // doesn't have to be under the finger.
    fieldEl.addEventListener('pointerdown', (event) => {
        if (event.isPrimary && event.button === 0 && draft) {
            drag = {
                x: event.clientX, y: event.clientY, from: pointAt(event), center: centerOf(draft), hasMoved: false,
            };
            fieldEl.setPointerCapture(event.pointerId);
        }
    });
    fieldEl.addEventListener('pointermove', (event) => {
        if (!drag || !draft || !event.isPrimary) {
            return;
        }
        drag.hasMoved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > DRAG_START;
        if (drag.hasMoved) {
            const [row, col] = pointAt(event);
            moveDraft([drag.center[0] + row - drag.from[0], drag.center[1] + col - drag.from[1]]);
        }
    });
    fieldEl.addEventListener('pointerup', (event) => {
        if (drag && draft && event.isPrimary && !drag.hasMoved) {
            moveDraft(pointAt(event));
        }
        drag = null;
    });
    fieldEl.addEventListener('pointercancel', () => {
        drag = null;
    });

    function moveDraft(center) {
        const next = putAt(draft.piece, draft.turn, center, SNAP);
        if (next.row !== draft.row || next.col !== draft.col || next.fits !== draft.fits) {
            draft = next;
            party.redraw();
        }
    }

    fieldEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const key = event.key.toLowerCase();
        if (!draft || (!step && !['r', 'f', 'enter'].includes(key)) || event.ctrlKey || event.metaKey) {
            return;
        }
        event.preventDefault();
        if (step) {
            const [row, col] = centerOf(draft);
            draft = putAt(draft.piece, draft.turn, [row + step[0], col + step[1]], 0.1);
            party.redraw();
        } else if (key === 'r') {
            turnDraft(nextTurn(draft.turn));
        } else if (key === 'f') {
            turnDraft(flipTurn(draft.turn));
        } else {
            place();
        }
    });

    byId('turn-piece').addEventListener('click', () => turnDraft(nextTurn(draft.turn)));
    byId('flip-piece').addEventListener('click', () => turnDraft(flipTurn(draft.turn)));
    placeEl.addEventListener('click', place);

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Corner Blocks',
        message: 'Take turns placing pieces. Your first one must cover your corner of the board.\n'
            + 'After that, each piece must touch a corner of one of your own, but never share a side '
            + 'with one. It can sit against other players\' pieces in any way.\n'
            + 'The dots are corners you can build from. When nobody can place any more, '
            + 'whoever covered the most squares wins.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    // Checks that a saved game's board and pieces agree.
    function isValidState(state, count) {
        const fresh = Rules.start(0, count);
        const lists = [state.left, state.done, state.out, state.last];
        return state.count === count && state.size === fresh.size && typeof state.isOver === 'boolean'
            && state.board.length === fresh.board.length && lists.every((list) => list.length === count)
            && Number.isInteger(state.turn) && state.turn >= 0 && state.turn < count
            && state.out.every((isOut) => isOut === false)
            && state.left.every((pieces, seat) => (
                pieces.every((piece, i) => piece in PIECES && (i === 0 || piece > pieces[i - 1]))
                && [...state.board].filter((mark) => mark === String(seat)).length
                    === Rules.scoreOf(state, seat)))
            && state.last.every((squares) => squares === null
                || squares.every((square) => Number.isInteger(square) && square < fresh.board.length))
            && (state.isOver || Rules.eachMove(
                Rules.mapFor(state, state.turn), state.left[state.turn], () => true));
    }

    function hear(before, { view }) {
        if (view.board !== before.view.board) {
            Sound.place(2);
        }
    }

    const party = Party.createGame({
        name: 'corner-blocks',
        hear,
        rules: Rules,
        isLong: ({ view }) => view.last.some(Boolean),
        delay: 500,
        score: ({ view }, seat) => `${Rules.scoreOf(view, seat)}${
            view.done[seat] && !view.isOver ? ' done' : ''}`,
        draw,
        chooseMove,
        describe,
        note,
        isValidState,
    });
})();
