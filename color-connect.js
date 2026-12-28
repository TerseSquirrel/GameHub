(() => {
    'use strict';

    const NAME = 'color-connect';
    const SIZES = [5, 6, 7, 8, 9];
    const COLORS = [
        '#e0393e', '#2f7de1', '#2fa84f', '#f2c52b', '#f07f23', '#8e44c9',
        '#2cc4c9', '#ee6fb0', '#9a6236', '#9fb0bd', '#a6d93b', '#5a63d8',
    ];
    const SHORTEST_LINE = 3;
    const POPUP_DELAY_MS = 500;
    const SVG_NS = 'http://www.w3.org/2000/svg';

    const boardEl = document.getElementById('board');
    const filledEl = document.getElementById('filled');
    const bestEl = document.getElementById('best');
    const levelEl = document.getElementById('level');
    const timer = GameHub.createTimer(document.getElementById('time'), save);

    let size = 5;
    // For each color, the squares of the line it was made with. The ends are
    // the dots.
    let answer = [];
    // For each color, the squares the player has drawn, in order.
    let lines = [];
    let hinted = false;
    let solved = false;
    // The color being drawn, or -1.
    let drawing = -1;
    // Fastest win in seconds for each size.
    let best = {};

    // ----- Making puzzles -----

    function areNeighbors(a, b) {
        const rows = Math.abs(Math.floor(a / size) - Math.floor(b / size));
        const cols = Math.abs((a % size) - (b % size));
        return rows + cols === 1;
    }

    function neighborsOf(square) {
        return [square - size, square + size, square - 1, square + 1]
            .filter((other) => other >= 0 && other < size * size && areNeighbors(square, other));
    }

    const pick = (items) => items[Math.floor(Math.random() * items.length)];

    // Rewires one end of a path that visits every square, giving another one.
    function rewire(path) {
        const flipped = Math.random() < 0.5 ? [...path] : [...path].reverse();
        const end = flipped.at(-1);
        const join = flipped.indexOf(pick(neighborsOf(end).filter((square) => square !== flipped.at(-2))));
        return join < 0 ? flipped : [...flipped.slice(0, join + 1), ...flipped.slice(join + 1).reverse()];
    }

    // Cuts a path into lines, each as long as it can be without touching itself.
    function cut(path) {
        const parts = [];
        let part = [];
        for (const square of path) {
            if (part.slice(0, -1).some((other) => areNeighbors(other, square))) {
                parts.push(part);
                part = [];
            }
            part.push(square);
        }
        parts.push(part);
        return parts;
    }

    // Fewer, longer lines make a better puzzle. Very short ones are the worst.
    function cost(parts) {
        const short = parts.filter((part) => part.length < SHORTEST_LINE).length;
        return Math.max(0, parts.length - size) + short * 3;
    }

    // Starts with a path that snakes through every square and keeps rewiring it
    // until it cuts into about as many lines as the board is wide. Every puzzle
    // can be solved, because the lines are its answer.
    function makeAnswer() {
        let path = [];
        for (let row = 0; row < size; row++) {
            const squares = Array.from({ length: size }, (_, col) => row * size + col);
            path.push(...(row % 2 ? squares.reverse() : squares));
        }
        for (let i = 0; i < size * size * 10; i++) {
            path = rewire(path);
        }

        let parts = cut(path);
        let currentCost = cost(parts);
        for (let heat = 1; currentCost > 0 && heat > 0.05; heat *= 0.9995) {
            const nextPath = rewire(path);
            const nextParts = cut(nextPath);
            const nextCost = cost(nextParts);
            if (nextCost <= currentCost || Math.random() < Math.exp((currentCost - nextCost) / heat)) {
                path = nextPath;
                parts = nextParts;
                currentCost = nextCost;
            }
        }
        return parts;
    }

    function createAnswer() {
        let parts;
        do {
            parts = makeAnswer();
        } while (parts.length > COLORS.length || parts.some((part) => part.length < SHORTEST_LINE));
        return parts;
    }

    // ----- Rules -----

    const dotsOf = (color) => [answer[color][0], answer[color].at(-1)];
    const dotColorAt = (square) => answer.findIndex((_, color) => dotsOf(color).includes(square));
    const lineColorAt = (square) => lines.findIndex((line) => line.includes(square));

    function isJoined(color) {
        const line = lines[color];
        const [first, last] = dotsOf(color);
        return line.length > 1 && line.includes(first) && line.includes(last);
    }

    const countFilled = () => new Set([...lines, ...answer.map((_, color) => dotsOf(color))].flat()).size;

    // Starts drawing from a dot, or picks up a line that is already there.
    function startLine(square) {
        const dotColor = dotColorAt(square);
        const color = dotColor >= 0 ? dotColor : lineColorAt(square);
        if (color < 0) {
            return;
        }
        drawing = color;
        lines[color] = dotColor >= 0
            ? [square]
            : lines[color].slice(0, lines[color].indexOf(square) + 1);
        timer.start();
        draw();
    }

    // Takes the line one square further. Returns false if it can't go there.
    function extendLine(square) {
        const line = lines[drawing];
        const already = line.indexOf(square);
        if (already >= 0) {
            // Going back over the line shortens it.
            lines[drawing] = line.slice(0, already + 1);
            return true;
        }
        const dotColor = dotColorAt(square);
        if (isJoined(drawing) || !areNeighbors(line.at(-1), square)
            || (dotColor >= 0 && dotColor !== drawing)) {
            return false;
        }
        // Drawing across another line cuts it off there.
        const crossed = lineColorAt(square);
        if (crossed >= 0) {
            lines[crossed] = lines[crossed].slice(0, lines[crossed].indexOf(square));
        }
        line.push(square);
        return true;
    }

    // Follows the pointer, stepping through squares it skipped over.
    function drawToward(square) {
        for (let steps = 0; steps < size * 2; steps++) {
            const from = lines[drawing].at(-1);
            if (from === square) {
                break;
            }
            if (lines[drawing].includes(square)) {
                extendLine(square);
                break;
            }
            const down = Math.floor(square / size) - Math.floor(from / size);
            const across = (square % size) - (from % size);
            const byRow = from + Math.sign(down) * size;
            const byCol = from + Math.sign(across);
            const choices = Math.abs(down) >= Math.abs(across) ? [byRow, byCol] : [byCol, byRow];
            if (!choices.some((next) => next !== from && extendLine(next))) {
                break;
            }
        }
        draw();
    }

    function endLine() {
        if (drawing >= 0) {
            // A lone square is just the dot.
            if (lines[drawing].length === 1) {
                lines[drawing] = [];
            }
            drawing = -1;
            afterChange();
        }
    }

    function afterChange() {
        draw();
        if (countFilled() === size * size && answer.every((_, color) => isJoined(color))) {
            finish();
        }
        save();
    }

    function finish() {
        solved = true;
        timer.stop();
        const seconds = timer.seconds();
        const isBest = !hinted && (best[size] === undefined || seconds < best[size]);
        if (isBest) {
            best[size] = seconds;
        }
        draw();
        GameHub.showPopup({
            title: 'Solved!',
            message: `You finished in ${GameHub.formatTime(seconds)}${hinted ? ' with some help' : ''}.${isBest ? ' That is your best yet!' : ''}`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    // Draws one line of the answer, clearing anything in its way.
    function giveHint() {
        if (solved || GameHub.isPopupOpen()) {
            return;
        }
        const matches = (color) => lines[color].length === answer[color].length
            && lines[color].every((square) => answer[color].includes(square));
        const color = answer.findIndex((_, i) => !matches(i));
        if (color < 0) {
            return;
        }
        hinted = true;
        timer.start();
        lines = lines.map((line) => {
            const crossing = line.findIndex((square) => answer[color].includes(square));
            const kept = crossing < 0 ? line : line.slice(0, crossing);
            return kept.length > 1 ? kept : [];
        });
        lines[color] = [...answer[color]];
        afterChange();
    }

    function clearLines() {
        if (!solved && !GameHub.isPopupOpen()) {
            lines = answer.map(() => []);
            draw();
            save();
        }
    }

    // ----- Drawing -----

    const centerOf = (square) => ({
        x: (square % size) * 10 + 5,
        y: Math.floor(square / size) * 10 + 5,
    });

    function svg(name, attributes, text = '') {
        const el = document.createElementNS(SVG_NS, name);
        Object.entries(attributes).forEach(([key, value]) => el.setAttribute(key, value));
        el.textContent = text;
        return el;
    }

    function draw() {
        const width = size * 10;
        const root = svg('svg', { viewBox: `0 0 ${width} ${width}` });

        lines.forEach((line, color) => {
            line.forEach((square) => {
                const { x, y } = centerOf(square);
                root.append(svg('rect', {
                    x: x - 5, y: y - 5, width: 10, height: 10, fill: COLORS[color], opacity: 0.25,
                }));
            });
        });

        let grid = '';
        for (let i = 0; i <= size; i++) {
            grid += `M${i * 10} 0V${width}M0 ${i * 10}H${width}`;
        }
        root.append(svg('path', { d: grid, class: 'grid-lines' }));

        lines.forEach((line, color) => {
            if (line.length > 1) {
                const points = line.map(centerOf).map(({ x, y }) => `${x},${y}`).join(' ');
                root.append(svg('polyline', { points, stroke: COLORS[color], class: 'line' }));
            }
        });
        answer.forEach((_, color) => {
            // Letters tell the colors apart for anyone who can't.
            const letter = String.fromCharCode(65 + color);
            dotsOf(color).forEach((square) => {
                const { x, y } = centerOf(square);
                root.append(svg('circle', { cx: x, cy: y, r: 3.4, fill: COLORS[color] }));
                root.append(svg('text', { x, y, class: 'dot-letter' }, letter));
            });
        });

        boardEl.replaceChildren(root);
        filledEl.textContent = `${Math.floor((countFilled() / (size * size)) * 100)}%`;
        bestEl.textContent = best[size] === undefined ? '-' : GameHub.formatTime(best[size]);
    }

    // ----- Setup -----

    function save() {
        GameHub.save(NAME, {
            size, answer, lines, hinted, solved, seconds: timer.seconds(), best,
        });
    }

    function newGame() {
        GameHub.hidePopup();
        answer = createAnswer();
        lines = answer.map(() => []);
        hinted = false;
        solved = false;
        drawing = -1;
        levelEl.value = size;
        timer.reset();
        draw();
        save();
    }

    function canRestore(saved) {
        const inBoard = (square) => Number.isInteger(square) && square >= 0 && square < size * size;
        return !saved.solved && Array.isArray(saved.answer) && Array.isArray(saved.lines)
            && saved.lines.length === saved.answer.length
            && saved.answer.length <= COLORS.length
            && saved.lines.every((line) => Array.isArray(line) && line.every(inBoard))
            && new Set(saved.answer.flat().filter(inBoard)).size === size * size;
    }

    function start() {
        const saved = GameHub.load(NAME);
        best = saved.best || {};
        size = SIZES.includes(saved.size) ? saved.size : 5;
        if (!canRestore(saved)) {
            newGame();
            return;
        }
        ({ answer, lines } = saved);
        hinted = Boolean(saved.hinted);
        levelEl.value = size;
        timer.reset(saved.seconds || 0);
        draw();
    }

    // ----- Input -----

    // The square under the pointer. Outside the board, the nearest one.
    function squareAt(event) {
        const box = boardEl.getBoundingClientRect();
        const toIndex = (offset, length) => (
            Math.min(size - 1, Math.max(0, Math.floor((offset / length) * size)))
        );
        return toIndex(event.clientY - box.top, box.height) * size
            + toIndex(event.clientX - box.left, box.width);
    }

    boardEl.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || event.button !== 0 || solved || GameHub.isPopupOpen()) {
            return;
        }
        try {
            boardEl.setPointerCapture(event.pointerId);
        } catch {
            // The pointer has already gone. The press still works.
        }
        startLine(squareAt(event));
    });

    boardEl.addEventListener('pointermove', (event) => {
        if (drawing >= 0 && event.isPrimary) {
            drawToward(squareAt(event));
        }
    });

    for (const type of ['pointerup', 'pointercancel']) {
        boardEl.addEventListener(type, endLine);
    }

    document.getElementById('clear').addEventListener('click', clearLines);
    document.getElementById('hint').addEventListener('click', giveHint);
    document.getElementById('new-game').addEventListener('click', newGame);
    levelEl.addEventListener('change', () => {
        size = Number(levelEl.value);
        newGame();
    });

    start();
})();
