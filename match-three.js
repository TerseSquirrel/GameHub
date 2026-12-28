(() => {
    'use strict';

    const SIZE = 8;
    const CELLS = SIZE * SIZE;
    const KINDS = 6;
    const START_MOVES = 30;
    const MAX_SHUFFLES = 500;

    const SWAP_MS = 160;
    const VANISH_MS = 190;
    const FALL_MS = 240;
    const SHUFFLE_MS = 450;
    const NOTICE_MS = 700;
    const POINTS_MS = 1000;
    const POPUP_DELAY_MS = 600;
    const HINT_MS = 8000;
    const SWIPE_THRESHOLD = 14;

    const KEYS = {
        ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
    };

    const boardEl = document.getElementById('board');
    const cellsEl = document.getElementById('cells');
    const tilesEl = document.getElementById('tiles');
    const marksEl = document.getElementById('marks');
    const cursorEl = document.getElementById('cursor');
    const noticeEl = document.getElementById('notice');
    const movesBoxEl = document.getElementById('moves-box');
    const scoreEl = document.getElementById('score');
    const movesEl = document.getElementById('moves');
    const bestEl = document.getElementById('best');

    // The game as it stands once the board has settled. A turn is worked out
    // and saved in full before it is animated, so leaving halfway is safe.
    // board is a row-major array of gem kinds.
    let board = [];
    let score = 0;
    let moves = 0;
    let best = 0;

    // What is on screen: a { kind, el } for each cell, or null while a gap shows.
    let gems = [];

    // Goes up with every turn and new game, so an older animation knows to stop.
    let turn = 0;
    let busy = false;
    let picked = null;
    // Two gems to swap as soon as the board has settled.
    let queued = null;
    let cursor = 0;
    let hintTimer = 0;
    let bonusTimer = 0;

    // ----- Rules -----

    const rowOf = (index) => Math.floor(index / SIZE);
    const colOf = (index) => index % SIZE;
    const randomKind = () => Math.floor(Math.random() * KINDS);

    // The cell one step away, or -1 past the edge.
    function neighbor(index, [down, right]) {
        const row = rowOf(index) + down;
        const col = colOf(index) + right;
        const inside = row >= 0 && row < SIZE && col >= 0 && col < SIZE;
        return inside ? row * SIZE + col : -1;
    }

    function areNeighbors(a, b) {
        return Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b)) === 1;
    }

    function swapped(cells, a, b) {
        const next = [...cells];
        [next[a], next[b]] = [next[b], next[a]];
        return next;
    }

    // The straight lines of three or more, as lists of cells.
    function findLines(cells) {
        const lines = [];
        for (const step of [[0, 1], [1, 0]]) {
            for (let i = 0; i < CELLS; i++) {
                const before = neighbor(i, step.map((value) => -value));
                if (before >= 0 && cells[before] === cells[i]) {
                    continue;
                }
                const line = [];
                for (let at = i; at >= 0 && cells[at] === cells[i]; at = neighbor(at, step)) {
                    line.push(at);
                }
                if (line.length >= 3) {
                    lines.push(line);
                }
            }
        }
        return lines;
    }

    // Lines that cross count as one match, so an L or a T is a match of five.
    function findMatches(cells) {
        let matches = [];
        for (const line of findLines(cells)) {
            const crosses = (match) => line.some((index) => match.includes(index));
            const joined = [...new Set([line, ...matches.filter(crosses)].flat())];
            matches = [...matches.filter((match) => !crosses(match)), joined];
        }
        return matches;
    }

    // 30 for three, 80 for four, 150 for five, times the step of the chain.
    function pointsFor(length, step) {
        return 10 * length * (length - 2) * step;
    }

    function extraMovesFor(length) {
        return Math.min(length - 3, 2);
    }

    // Drops the gems into the gaps, and new ones in from above.
    function fall(cells, gaps) {
        const next = [];
        for (let col = 0; col < SIZE; col++) {
            const column = [];
            for (let row = SIZE - 1; row >= 0; row--) {
                if (!gaps.has(row * SIZE + col)) {
                    column.push(cells[row * SIZE + col]);
                }
            }
            for (let i = 0; i < SIZE; i++) {
                next[(SIZE - 1 - i) * SIZE + col] = i < column.length ? column[i] : randomKind();
            }
        }
        return next;
    }

    // Plays the chain out, and lists the matches and the board after each step.
    function settle(cells) {
        const steps = [];
        for (let found = findMatches(cells); found.length; found = findMatches(cells)) {
            const step = steps.length + 1;
            const matches = found.map((match) => ({
                cells: match,
                points: pointsFor(match.length, step),
                extra: extraMovesFor(match.length),
            }));
            cells = fall(cells, new Set(found.flat()));
            steps.push({ matches, board: cells });
        }
        return steps;
    }

    // Every swap that makes a match, as pairs of cells.
    function possibleMoves(cells) {
        const found = [];
        for (let i = 0; i < CELLS; i++) {
            for (const step of [[0, 1], [1, 0]]) {
                const other = neighbor(i, step);
                if (other >= 0 && cells[i] !== cells[other]
                    && findLines(swapped(cells, i, other)).length) {
                    found.push([i, other]);
                }
            }
        }
        return found;
    }

    function isPlayable(cells) {
        return !findLines(cells).length && possibleMoves(cells).length > 0;
    }

    function createBoard() {
        let cells;
        do {
            cells = [];
            for (let i = 0; i < CELLS; i++) {
                let kind;
                do {
                    kind = randomKind();
                } while ((colOf(i) > 1 && kind === cells[i - 1] && kind === cells[i - 2])
                    || (rowOf(i) > 1 && kind === cells[i - SIZE] && kind === cells[i - 2 * SIZE]));
                cells.push(kind);
            }
        } while (!isPlayable(cells));
        return cells;
    }

    // Where each cell takes its gem from, or null if no order was found.
    function shuffleOrder(cells) {
        const order = cells.map((_, i) => i);
        for (let tries = 0; tries < MAX_SHUFFLES; tries++) {
            for (let i = CELLS - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [order[i], order[j]] = [order[j], order[i]];
            }
            if (isPlayable(order.map((from) => cells[from]))) {
                return order;
            }
        }
        return null;
    }

    // ----- Turns -----

    function swap(gemA, gemB) {
        if (moves === 0) {
            return;
        }
        pick(null);
        if (busy) {
            queued = [gemA, gemB];
            return;
        }
        const a = gems.indexOf(gemA);
        const b = gems.indexOf(gemB);
        const steps = settle(swapped(board, a, b));
        if (steps.length) {
            playTurn(a, b, steps);
        } else {
            refuseSwap(a, b);
        }
    }

    async function refuseSwap(a, b) {
        const id = startAnimation();
        for (let i = 0; i < 2; i++) {
            swapGems(a, b);
            if (!await stage(id, 'swap', SWAP_MS)) {
                return;
            }
        }
        finishAnimation();
    }

    async function playTurn(a, b, steps) {
        const shown = { score, moves: moves - 1 };
        const matches = steps.flatMap((step) => step.matches);
        const sum = (key) => matches.reduce((total, match) => total + match[key], 0);
        const oldBest = best;
        score += sum('points');
        moves += sum('extra') - 1;
        best = Math.max(best, score);
        board = steps.at(-1).board;
        const settled = board;
        const stuck = moves > 0 && !possibleMoves(board).length;
        const order = stuck ? shuffleOrder(board) : null;
        if (stuck) {
            board = order ? order.map((from) => board[from]) : createBoard();
        }
        save();

        const id = startAnimation();
        const showScores = () => drawScores(shown.score, shown.moves, Math.max(oldBest, shown.score));
        showScores();
        swapGems(a, b);
        if (!await stage(id, 'swap', SWAP_MS)) {
            return;
        }
        for (const [i, step] of steps.entries()) {
            step.matches.forEach((match, j) => {
                shown.score += match.points;
                shown.moves += match.extra;
                showPoints(match, j === 0 ? i + 1 : 1);
                match.cells.forEach((index) => gems[index].el.classList.add('gone'));
            });
            showScores();
            if (!await stage(id, 'vanish', VANISH_MS)) {
                return;
            }
            dropGems(step);
            if (!await stage(id, 'fall', FALL_MS)) {
                return;
            }
        }
        if (stuck) {
            showNotice('No match possible. Shuffling!');
            if (!await stage(id, 'wait', NOTICE_MS)) {
                return;
            }
            shuffleGems(order || settled.map((_, i) => i));
            if (!await stage(id, 'shuffle', SHUFFLE_MS)) {
                return;
            }
            showNotice('');
        }
        finishAnimation();
        if (moves === 0) {
            showResult(POPUP_DELAY_MS);
        }
    }

    function startAnimation() {
        busy = true;
        clearHint();
        return ++turn;
    }

    // Waits for a stage to end. False if the turn was called off meanwhile.
    async function stage(id, name, time) {
        tilesEl.dataset.stage = name;
        tilesEl.style.setProperty('--time', `${time}ms`);
        await new Promise((resolve) => setTimeout(resolve, time));
        return id === turn;
    }

    function finishAnimation() {
        busy = false;
        if (picked && !gems.includes(picked)) {
            pick(null);
        }
        const [a, b] = (queued || []).map((gem) => gems.indexOf(gem));
        const next = queued;
        queued = null;
        waitForHint();
        if (next && a >= 0 && b >= 0 && areNeighbors(a, b)) {
            swap(...next);
        }
    }

    // ----- Drawing -----

    // Outlines on a 100 by 100 square, with the center their facets point to.
    const around = (count, point) => Array.from({ length: count }, (_, i) => point(i * 2 * Math.PI / count, i));
    const SHAPES = [
        { // Heart
            color: '#d9304a',
            center: [50, 46],
            points: around(20, (t) => [
                50 + 2.75 * 16 * Math.sin(t) ** 3,
                47 - 2.75 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
            ]),
        },
        { // Star
            color: '#f2b21d',
            center: [50, 53],
            points: around(10, (t, i) => {
                const radius = i % 2 ? 25 : 48;
                return [50 + radius * Math.sin(t), 53 - radius * Math.cos(t)];
            }),
        },
        { // Square
            color: '#2fa84f',
            center: [50, 50],
            points: [[24, 10], [76, 10], [90, 24], [90, 76], [76, 90], [24, 90], [10, 76], [10, 24]],
        },
        { // Round
            color: '#2f7fe0',
            center: [50, 50],
            points: around(16, (t) => [50 + 43 * Math.sin(t), 50 - 43 * Math.cos(t)]),
        },
        { // Triangle
            color: '#a04fd6',
            center: [50, 60],
            points: [[44, 9], [56, 9], [95, 80], [89, 90], [11, 90], [5, 80]],
        },
        { // Diamond
            color: '#e3edf5',
            center: [50, 50],
            points: [[50, 3], [86, 50], [50, 97], [14, 50]],
        },
    ];
    const FACET_SCALE = 0.55;

    // Facets that face the light, at the top left, are paler than the others.
    function gemSymbol({ color, center, points }, kind) {
        const inner = points.map((point) => point.map((value, axis) => (
            center[axis] + (value - center[axis]) * FACET_SCALE)));
        const polygon = (corners, fill, opacity) => `<polygon points="${corners
            .map((corner) => corner.map((value) => value.toFixed(1)).join()).join(' ')
        }" fill="${fill}" fill-opacity="${opacity.toFixed(2)}"/>`;
        const facets = points.map(([x, y], i) => {
            const next = (i + 1) % points.length;
            const [dx, dy] = [points[next][0] - x, points[next][1] - y];
            const light = (dx * 0.85 - dy * 0.5) / Math.hypot(dx, dy);
            const corners = [points[i], points[next], inner[next], inner[i]];
            return light > 0 ? polygon(corners, '#fff', light * 0.5) : polygon(corners, '#000', light * -0.38);
        });
        return `<symbol id="gem-${kind}" viewBox="0 0 100 100">
            <g stroke="${color}" stroke-width="5" stroke-linejoin="round">${polygon(points, color, 1)}</g>
            ${facets.join('')}${polygon(inner, '#fff', 0.16)}
        </symbol>`;
    }

    function drawShapes() {
        const holder = document.createElement('div');
        holder.innerHTML = `<svg width="0" height="0" style="position: absolute" aria-hidden="true">${
            SHAPES.map(gemSymbol).join('')}</svg>`;
        document.body.append(holder.firstElementChild);
    }

    function createGem(kind, row, col) {
        const el = document.createElement('div');
        el.className = 'tile';
        const gem = { kind, el };
        drawGem(gem);
        place(el, row, col);
        tilesEl.append(el);
        return gem;
    }

    function drawGem({ kind, el }) {
        el.dataset.kind = kind;
        el.innerHTML = `<svg class="gem" aria-hidden="true"><use href="#gem-${kind}"/></svg>`;
    }

    function place(el, row, col) {
        el.style.setProperty('--row', row);
        el.style.setProperty('--col', col);
    }

    function placeGems() {
        gems.forEach((gem, i) => gem && place(gem.el, rowOf(i), colOf(i)));
    }

    function drawBoard() {
        tilesEl.replaceChildren();
        gems = board.map((kind, i) => createGem(kind, rowOf(i), colOf(i)));
    }

    function swapGems(a, b) {
        gems = swapped(gems, a, b);
        placeGems();
    }

    // Removes the matched gems, and moves the rest to the board after this step.
    function dropGems(step) {
        for (const index of step.matches.flatMap((match) => match.cells)) {
            gems[index].el.remove();
            gems[index] = null;
        }
        const next = [];
        for (let col = 0; col < SIZE; col++) {
            const cellAt = (row) => row * SIZE + col;
            const rows = Array.from({ length: SIZE }, (_, row) => row);
            const kept = rows.map((row) => gems[cellAt(row)]).filter(Boolean);
            const added = SIZE - kept.length;
            for (const row of rows) {
                next[cellAt(row)] = row < added
                    ? createGem(step.board[cellAt(row)], row - added, col)
                    : kept[row - added];
            }
        }
        gems = next;
        // New gems have to be drawn above the board once, or they would not slide.
        tilesEl.getBoundingClientRect();
        placeGems();
    }

    // The kinds only change if no order was found and the board is a new one.
    function shuffleGems(order) {
        gems = order.map((from) => gems[from]);
        gems.forEach((gem, i) => {
            if (gem.kind !== board[i]) {
                gem.kind = board[i];
                drawGem(gem);
            }
        });
        placeGems();
    }

    function drawScores(shownScore = score, shownMoves = moves, shownBest = best) {
        scoreEl.textContent = shownScore;
        movesEl.textContent = shownMoves;
        bestEl.textContent = shownBest;
    }

    // Floats the points up from the match, with any extra moves it earned.
    function showPoints({ cells, points, extra }, step) {
        const el = document.createElement('div');
        el.className = 'points';
        const addLine = (tag, className, text) => {
            const line = document.createElement(tag);
            line.className = className;
            line.textContent = text;
            el.append(line);
        };
        addLine('span', '', `+${points}`);
        if (step > 1) {
            addLine('small', '', `Chain x${step}`);
        }
        if (extra) {
            addLine('span', 'extra', extra === 1 ? '+1 move' : `+${extra} moves`);
            movesBoxEl.classList.add('bonus');
            clearTimeout(bonusTimer);
            bonusTimer = setTimeout(() => movesBoxEl.classList.remove('bonus'), POINTS_MS);
        }
        // The middle of the match, kept far enough from the edges to be read.
        const middle = (part) => {
            const mean = cells.reduce((sum, index) => sum + part(index), 0) / cells.length;
            return `${(Math.min(Math.max(mean, 1), SIZE - 2) + 0.5) * 100 / SIZE}%`;
        };
        el.style.left = middle(colOf);
        el.style.top = middle(rowOf);
        marksEl.append(el);
        setTimeout(() => el.remove(), POINTS_MS);
    }

    function showNotice(text) {
        noticeEl.classList.toggle('visible', Boolean(text));
        if (text) {
            noticeEl.textContent = text;
        }
    }

    function showResult(delay) {
        const isBest = score > 0 && score === best;
        GameHub.showPopup({
            title: isBest ? 'Best Score!' : 'Game Over',
            message: isBest ? `You scored ${score}, your best so far.` : `You scored ${score}. Your best is ${best}.`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay,
        });
    }

    // ----- Hint -----

    function clearHint() {
        clearTimeout(hintTimer);
        tilesEl.querySelectorAll('.hinted').forEach((el) => el.classList.remove('hinted'));
    }

    // Points out a random move after a while without input.
    function waitForHint() {
        clearHint();
        if (busy || moves === 0) {
            return;
        }
        hintTimer = setTimeout(() => {
            const found = possibleMoves(board);
            const move = found[Math.floor(Math.random() * found.length)];
            move.forEach((index) => gems[index].el.classList.add('hinted'));
        }, HINT_MS);
    }

    // ----- Input -----

    function pick(gem) {
        if (picked) {
            picked.el.classList.remove('picked');
        }
        picked = gem;
        if (picked) {
            picked.el.classList.add('picked');
        }
    }

    // Picks a gem, puts it back, or swaps the picked one with a neighbor.
    function choose(gem) {
        const from = gems.indexOf(picked);
        if (gem === picked) {
            pick(null);
        } else if (from >= 0 && areNeighbors(from, gems.indexOf(gem))) {
            swap(picked, gem);
        } else {
            pick(gem);
        }
    }

    function moveCursor(index) {
        cursor = index;
        place(cursorEl, rowOf(cursor), colOf(cursor));
    }

    function pressArrow(direction) {
        // Takes the focus off a button, so Space does not press it again.
        boardEl.focus({ preventScroll: true });
        if (cursorEl.hidden) {
            cursorEl.hidden = false;
            return;
        }
        // A picked gem may have fallen since, and the cursor goes with it.
        const from = picked ? gems.indexOf(picked) : cursor;
        const to = from < 0 ? -1 : neighbor(from, direction);
        if (to < 0) {
            return;
        }
        if (picked) {
            if (!gems[to]) {
                return;
            }
            swap(picked, gems[to]);
        }
        moveCursor(to);
    }

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || GameHub.isPopupOpen() || moves === 0) {
            return;
        }
        const direction = KEYS[event.code];
        const isPress = ['Space', 'Enter', 'NumpadEnter'].includes(event.code)
            && !event.target.closest('button, a');
        if (direction) {
            event.preventDefault();
            if (!event.repeat || !picked) {
                pressArrow(direction);
            }
        } else if (isPress) {
            event.preventDefault();
            if (cursorEl.hidden) {
                cursorEl.hidden = false;
            } else if (!event.repeat && gems[cursor]) {
                choose(gems[cursor]);
            }
        } else if (event.code === 'Escape') {
            pick(null);
        } else {
            return;
        }
        waitForHint();
    });

    function cellAt({ clientX, clientY }) {
        const rect = tilesEl.getBoundingClientRect();
        const part = (offset, length) => Math.min(Math.max(Math.floor(offset / length * SIZE), 0), SIZE - 1);
        return part(clientY - rect.top, rect.height) * SIZE + part(clientX - rect.left, rect.width);
    }

    // The press being made. It is a swipe once it has gone far enough, else a tap.
    let press = null;

    boardEl.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || event.button !== 0 || moves === 0) {
            return;
        }
        const index = cellAt(event);
        cursorEl.hidden = true;
        moveCursor(index);
        waitForHint();
        if (gems[index]) {
            press = { gem: gems[index], x: event.clientX, y: event.clientY };
            boardEl.setPointerCapture(event.pointerId);
        }
    });

    boardEl.addEventListener('pointermove', (event) => {
        if (!press || !event.isPrimary) {
            return;
        }
        const dx = event.clientX - press.x;
        const dy = event.clientY - press.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) {
            return;
        }
        const { gem } = press;
        press = null;
        const from = gems.indexOf(gem);
        const direction = Math.abs(dx) > Math.abs(dy) ? [0, Math.sign(dx)] : [Math.sign(dy), 0];
        const to = from < 0 ? -1 : neighbor(from, direction);
        if (to >= 0 && gems[to]) {
            swap(gem, gems[to]);
        }
    });

    boardEl.addEventListener('pointerup', (event) => {
        if (press && event.isPrimary) {
            const { gem } = press;
            press = null;
            if (gems.includes(gem)) {
                choose(gem);
            }
        }
    });

    boardEl.addEventListener('pointercancel', () => {
        press = null;
    });

    // ----- Saving -----

    function save() {
        GameHub.save('match-three', { board, score, moves, best });
    }

    function isCount(value) {
        return Number.isInteger(value) && value >= 0;
    }

    function isValidGame(saved) {
        return Array.isArray(saved.board)
            && saved.board.length === CELLS
            && saved.board.every((kind) => isCount(kind) && kind < KINDS)
            && isCount(saved.score)
            && isCount(saved.moves)
            && !findLines(saved.board).length
            && (saved.moves === 0 || isPlayable(saved.board));
    }

    // ----- Setup -----

    function newGame() {
        GameHub.hidePopup();
        turn++;
        busy = false;
        queued = null;
        press = null;
        pick(null);
        showNotice('');
        marksEl.querySelectorAll('.points').forEach((el) => el.remove());
        movesBoxEl.classList.remove('bonus');
        board = createBoard();
        score = 0;
        moves = START_MOVES;
        drawBoard();
        drawScores();
        save();
        waitForHint();
    }

    function start() {
        drawShapes();
        for (let i = 0; i < CELLS; i++) {
            const cell = document.createElement('div');
            cell.className = 'cell';
            cellsEl.append(cell);
        }
        moveCursor(3 * SIZE + 3);

        const saved = GameHub.load('match-three');
        best = isCount(saved.best) ? saved.best : 0;
        if (!isValidGame(saved)) {
            newGame();
            return;
        }
        ({ board, score, moves } = saved);
        best = Math.max(best, score);
        drawBoard();
        drawScores();
        waitForHint();
        if (moves === 0) {
            showResult(0);
        }
    }

    document.getElementById('new-game').addEventListener('click', newGame);

    start();
})();
