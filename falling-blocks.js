(() => {
    'use strict';

    const NAME = 'falling-blocks';
    const COLS = 10;
    const ROWS = 20;
    // Rows above the top of the well, where pieces appear.
    const HIDDEN_ROWS = 2;
    const NEXT_COUNT = 3;

    // Each piece in a square box. Turning it turns the box.
    const PIECES = [
        { color: '#35b8c4', rows: ['....', 'XXXX', '....', '....'] },
        { color: '#e8c33a', rows: ['XX', 'XX'] },
        { color: '#9a5bd0', rows: ['.X.', 'XXX', '...'] },
        { color: '#4fae5a', rows: ['.XX', 'XX.', '...'] },
        { color: '#dd4b4b', rows: ['XX.', '.XX', '...'] },
        { color: '#4d79d8', rows: ['X..', 'XXX', '...'] },
        { color: '#e88b3a', rows: ['..X', 'XXX', '...'] },
    ];
    const LONG_PIECE = 0;
    const LINE_SCORES = [0, 100, 300, 500, 800];
    const LINES_PER_LEVEL = 10;

    const LOCK_MS = 500;
    // Moving a landed piece restarts the lock delay this many times at most.
    const MAX_LOCK_RESETS = 15;
    const SOFT_DROP_MS = 45;
    const REPEAT_DELAY_MS = 170;
    const REPEAT_MS = 45;
    const FLASH_MS = 180;
    // A flick is this fast, in pixels per millisecond, over its last moments.
    const FLICK_SPEED = 0.7;
    const FLICK_MS = 100;
    const POPUP_DELAY_MS = 500;

    // How far to try shifting a piece that has no room to turn, as [right, down],
    // by the way it faced before and after. The long piece has its own.
    const KICKS = {
        '01': [[-1, 0], [-1, -1], [0, 2], [-1, 2]],
        10: [[1, 0], [1, 1], [0, -2], [1, -2]],
        12: [[1, 0], [1, 1], [0, -2], [1, -2]],
        21: [[-1, 0], [-1, -1], [0, 2], [-1, 2]],
        23: [[1, 0], [1, -1], [0, 2], [1, 2]],
        32: [[-1, 0], [-1, 1], [0, -2], [-1, -2]],
        30: [[-1, 0], [-1, 1], [0, -2], [-1, -2]],
        '03': [[1, 0], [1, -1], [0, 2], [1, 2]],
    };
    const LONG_KICKS = {
        '01': [[-2, 0], [1, 0], [-2, 1], [1, -2]],
        10: [[2, 0], [-1, 0], [2, -1], [-1, 2]],
        12: [[-1, 0], [2, 0], [-1, -2], [2, 1]],
        21: [[1, 0], [-2, 0], [1, 2], [-2, -1]],
        23: [[2, 0], [-1, 0], [2, -1], [-1, 2]],
        32: [[-2, 0], [1, 0], [-2, 1], [1, -2]],
        30: [[1, 0], [-2, 0], [1, 2], [-2, -1]],
        '03': [[-1, 0], [2, 0], [-1, -2], [2, 1]],
    };

    const byId = (id) => document.getElementById(id);
    const wellEl = byId('well');
    const boardEl = byId('board');
    const coverEl = byId('cover');
    const pauseEl = byId('pause');
    const holdButtonEl = byId('hold-button');

    // The game, all of it plain data so that it can be saved:
    //   grid   rows of piece types, or -1 for empty
    //   piece  { type, turn, row, col }
    //   queue  the types to come
    let game = null;
    let best = 0;
    let playing = false;
    // Time built up toward the next fall, and toward locking a landed piece.
    let fallTime = 0;
    let lockTime = 0;
    let lockResets = 0;
    let softDrop = false;
    // Full rows being flashed before they go: { rows, left }.
    let clearing = null;
    let lastFrame = 0;

    // ----- Rules -----

    // SHAPES[type][turn] is a list of [row, col] squares.
    const SHAPES = PIECES.map(({ rows }) => {
        const n = rows.length;
        let squares = rows.flatMap((line, r) => [...line].flatMap((mark, c) => (mark === 'X' ? [[r, c]] : [])));
        return Array.from({ length: 4 }, () => {
            const current = squares;
            squares = squares.map(([r, c]) => [c, n - 1 - r]);
            return current;
        });
    });

    const squaresOf = ({ type, turn, row, col }) => (
        SHAPES[type][turn].map(([r, c]) => [row + r, col + c])
    );

    const fits = (piece) => squaresOf(piece).every(([r, c]) => (
        c >= 0 && c < COLS && r < ROWS + HIDDEN_ROWS && r >= 0 && game.grid[r][c] < 0
    ));

    const levelNow = () => Math.floor(game.lines / LINES_PER_LEVEL) + 1;

    // Milliseconds for a piece to fall one row.
    const fallDelay = () => Math.max(20, 1000 * (0.8 - (Math.min(levelNow(), 20) - 1) * 0.007) ** (Math.min(levelNow(), 20) - 1));

    const emptyRow = () => Array(COLS).fill(-1);

    // Deals all seven pieces in random order before repeating any.
    function fillQueue() {
        while (game.queue.length <= NEXT_COUNT) {
            const bag = PIECES.map((_, type) => type);
            for (let i = bag.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [bag[i], bag[j]] = [bag[j], bag[i]];
            }
            game.queue.push(...bag);
        }
    }

    function spawn(type) {
        const width = PIECES[type].rows.length;
        game.piece = { type, turn: 0, row: 0, col: Math.floor((COLS - width) / 2) };
        fallTime = 0;
        lockTime = 0;
        lockResets = 0;
        if (!fits(game.piece)) {
            gameOver();
        }
    }

    function spawnNext() {
        const type = game.queue.shift();
        fillQueue();
        game.holdUsed = false;
        spawn(type);
    }

    const canAct = () => playing && !clearing;

    function tryPlace(piece) {
        if (!fits(piece)) {
            return false;
        }
        game.piece = piece;
        // A little more time to adjust a piece that has landed.
        if (lockTime > 0 && lockResets < MAX_LOCK_RESETS) {
            lockTime = 0;
            lockResets++;
        }
        return true;
    }

    function move(cols) {
        return canAct() && tryPlace({ ...game.piece, col: game.piece.col + cols });
    }

    function rotate(direction) {
        if (!canAct()) {
            return;
        }
        const { type, turn } = game.piece;
        const turned = { ...game.piece, turn: (turn + direction + 4) % 4 };
        const kicks = (type === LONG_PIECE ? LONG_KICKS : KICKS)[`${turn}${turned.turn}`];
        [[0, 0], ...kicks].some(([right, down]) => (
            tryPlace({ ...turned, col: turned.col + right, row: turned.row + down })
        ));
    }

    const lowered = (piece) => ({ ...piece, row: piece.row + 1 });

    function landing() {
        let piece = game.piece;
        while (fits(lowered(piece))) {
            piece = lowered(piece);
        }
        return piece;
    }

    function stepDown() {
        if (!fits(lowered(game.piece))) {
            return false;
        }
        game.piece = lowered(game.piece);
        lockTime = 0;
        if (softDrop) {
            game.score++;
        }
        return true;
    }

    function hardDrop() {
        if (canAct()) {
            const landed = landing();
            game.score += (landed.row - game.piece.row) * 2;
            game.piece = landed;
            lock();
        }
    }

    function hold() {
        if (!canAct() || game.holdUsed) {
            return;
        }
        const held = game.held;
        game.held = game.piece.type;
        if (held < 0) {
            spawnNext();
        } else {
            spawn(held);
        }
        game.holdUsed = true;
    }

    function lock() {
        const squares = squaresOf(game.piece);
        squares.forEach(([r, c]) => { game.grid[r][c] = game.piece.type; });
        game.piece = null;
        if (squares.every(([r]) => r < HIDDEN_ROWS)) {
            gameOver();
            return;
        }
        const rows = game.grid.flatMap((row, r) => (row.every((type) => type >= 0) ? [r] : []));
        if (rows.length) {
            clearing = { rows, left: FLASH_MS };
        } else {
            spawnNext();
        }
    }

    function removeRows() {
        const { rows } = clearing;
        clearing = null;
        game.score += LINE_SCORES[rows.length] * levelNow();
        game.lines += rows.length;
        const kept = game.grid.filter((_, r) => !rows.includes(r));
        game.grid = [...rows.map(emptyRow), ...kept];
        spawnNext();
    }

    // Moves the game on by some milliseconds.
    function advance(elapsed) {
        if (clearing) {
            clearing.left -= elapsed;
            if (clearing.left <= 0) {
                removeRows();
            }
            return;
        }
        if (!fits(lowered(game.piece))) {
            fallTime = 0;
            lockTime += elapsed;
            if (lockTime >= LOCK_MS) {
                lock();
            }
            return;
        }
        const delay = softDrop ? Math.min(SOFT_DROP_MS, fallDelay()) : fallDelay();
        // Time saved up at a slower speed counts as one row at most.
        fallTime = Math.min(fallTime, delay) + elapsed;
        while (fallTime >= delay && stepDown()) {
            fallTime -= delay;
        }
    }

    // ----- Playing and pausing -----

    function showCover(title, text) {
        byId('cover-title').textContent = title;
        byId('cover-text').textContent = text;
        coverEl.hidden = false;
        pauseEl.disabled = true;
    }

    function play() {
        if (!playing && !game.over && !GameHub.isPopupOpen()) {
            playing = true;
            coverEl.hidden = true;
            pauseEl.disabled = false;
            // Otherwise Space would press the cover or button again.
            document.activeElement.blur();
            lastFrame = performance.now();
            requestAnimationFrame(frame);
        }
    }

    function pause() {
        if (playing) {
            playing = false;
            stopRepeats();
            showCover('Resume', 'Paused');
            save();
            draw();
            draw();
        }
    }

    function gameOver() {
        playing = false;
        game.over = true;
        stopRepeats();
        pauseEl.disabled = true;
        const isBest = game.score > best;
        best = Math.max(best, game.score);
        save();
        draw();
        draw();
        GameHub.showPopup({
            title: 'Game Over',
            message: `You scored ${game.score} with ${game.lines} lines.${isBest ? ' That is your best yet!' : ''}`,
            lost: !isBest,
            buttons: [{ label: 'New Game', onClick: () => { newGame(); play(); } }],
            delay: POPUP_DELAY_MS,
        });
    }

    function newGame() {
        GameHub.hidePopup();
        playing = false;
        clearing = null;
        stopRepeats();
        game = {
            grid: Array.from({ length: ROWS + HIDDEN_ROWS }, emptyRow),
            piece: null,
            queue: [],
            held: -1,
            holdUsed: false,
            score: 0,
            lines: 0,
            over: false,
        };
        fillQueue();
        spawnNext();
        showCover('Play', '');
        draw();
        save();
    }

    function save() {
        // Rows that were flashing are cleared first, so there is always a piece.
        if (clearing) {
            removeRows();
        }
        GameHub.save(NAME, { game, best });
    }

    function canRestore(saved) {
        const isType = (type, lowest) => Number.isInteger(type) && type >= lowest && type < PIECES.length;
        return Boolean(saved) && !saved.over && Array.isArray(saved.grid)
            && saved.grid.length === ROWS + HIDDEN_ROWS
            && saved.grid.every((row) => Array.isArray(row) && row.length === COLS && row.every((type) => isType(type, -1)))
            && Boolean(saved.piece) && isType(saved.piece.type, 0)
            && Array.isArray(saved.queue) && saved.queue.length >= NEXT_COUNT
            && saved.queue.every((type) => isType(type, 0)) && isType(saved.held, -1)
            && Number.isInteger(saved.score) && Number.isInteger(saved.lines);
    }

    // ----- Drawing -----

    // Matches a canvas to its size on the page. Returns its context and size.
    function prepare(canvas) {
        const scale = window.devicePixelRatio || 1;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
        }
        const context = canvas.getContext('2d');
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, width, height);
        return { context, width, height };
    }

    function drawSquare(context, x, y, side, color) {
        const edge = side * 0.12;
        context.fillStyle = color;
        context.fillRect(x + 0.5, y + 0.5, side - 1, side - 1);
        context.fillStyle = 'rgba(255, 255, 255, 0.3)';
        context.fillRect(x + 0.5, y + 0.5, side - 1, edge);
        context.fillRect(x + 0.5, y + 0.5, edge, side - 1);
        context.fillStyle = 'rgba(0, 0, 0, 0.25)';
        context.fillRect(x + 0.5, y + side - 0.5 - edge, side - 1, edge);
        context.fillRect(x + side - 0.5 - edge, y + 0.5, edge, side - 1);
    }

    function drawWell() {
        const { context, width, height } = prepare(boardEl);
        const side = width / COLS;

        context.strokeStyle = 'rgba(255, 255, 255, 0.07)';
        context.lineWidth = 1;
        context.beginPath();
        for (let c = 1; c < COLS; c++) {
            context.moveTo(c * side, 0);
            context.lineTo(c * side, height);
        }
        for (let r = 1; r < ROWS; r++) {
            context.moveTo(0, r * side);
            context.lineTo(width, r * side);
        }
        context.stroke();

        const square = (r, c, color) => drawSquare(context, c * side, (r - HIDDEN_ROWS) * side, side, color);
        game.grid.forEach((row, r) => {
            const flashing = clearing && clearing.rows.includes(r);
            row.forEach((type, c) => {
                if (type >= 0) {
                    square(r, c, flashing ? '#ffffff' : PIECES[type].color);
                }
            });
        });
        if (game.piece) {
            const { color } = PIECES[game.piece.type];
            if (!game.over) {
                context.strokeStyle = color;
                context.lineWidth = 1.5;
                squaresOf(landing()).forEach(([r, c]) => {
                    context.strokeRect(c * side + 2, (r - HIDDEN_ROWS) * side + 2, side - 4, side - 4);
                });
            }
            squaresOf(game.piece).forEach(([r, c]) => square(r, c, color));
        }
    }

    function drawPreview(canvas, types) {
        const { context, width, height } = prepare(canvas);
        const side = width / 5;
        const space = height / types.length;
        types.forEach((type, i) => {
            if (type < 0) {
                return;
            }
            const squares = SHAPES[type][0];
            const rows = squares.map(([r]) => r);
            const cols = squares.map(([, c]) => c);
            const top = Math.min(...rows);
            const left = Math.min(...cols);
            const x = (width - (Math.max(...cols) - left + 1) * side) / 2;
            const y = i * space + (space - (Math.max(...rows) - top + 1) * side) / 2;
            squares.forEach(([r, c]) => (
                drawSquare(context, x + (c - left) * side, y + (r - top) * side, side, PIECES[type].color)
            ));
        });
    }

    function draw() {
        drawWell();
        drawPreview(byId('hold'), [game.held]);
        drawPreview(byId('next'), game.queue.slice(0, NEXT_COUNT));
        holdButtonEl.classList.toggle('used', game.holdUsed);
        byId('score').textContent = game.score;
        byId('best').textContent = Math.max(best, game.score);
        byId('lines').textContent = game.lines;
        byId('level').textContent = levelNow();
    }

    function frame(now) {
        if (!playing) {
            return;
        }
        // A long gap means the browser was busy. Don't let the piece leap down.
        advance(Math.min(100, Math.max(0, now - lastFrame)));
        lastFrame = now;
        draw();
        if (playing) {
            requestAnimationFrame(frame);
        }
    }

    // ----- Keys and buttons -----

    const ACTIONS = {
        left: { press: () => move(-1), repeats: true },
        right: { press: () => move(1), repeats: true },
        down: { press: () => { softDrop = true; }, release: () => { softDrop = false; } },
        rotate: { press: () => rotate(1) },
        rotateBack: { press: () => rotate(-1) },
        drop: { press: hardDrop },
        hold: { press: hold },
    };
    const KEYS = {
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
        ArrowDown: 'down', KeyS: 'down', ArrowUp: 'rotate', KeyW: 'rotate', KeyX: 'rotate',
        KeyZ: 'rotateBack', Space: 'drop', KeyC: 'hold', ShiftLeft: 'hold', ShiftRight: 'hold',
    };

    // Repeat timers of the actions being held, by name.
    const held = new Map();

    function pressAction(name) {
        if (!playing || held.has(name)) {
            return;
        }
        const { press, repeats } = ACTIONS[name];
        press();
        if (repeats) {
            const repeat = () => {
                press();
                held.set(name, setTimeout(repeat, REPEAT_MS));
            };
            held.set(name, setTimeout(repeat, REPEAT_DELAY_MS));
        } else {
            held.set(name, 0);
        }
    }

    function releaseAction(name) {
        if (held.has(name)) {
            clearTimeout(held.get(name));
            held.delete(name);
            if (ACTIONS[name].release) {
                ACTIONS[name].release();
            }
        }
    }

    function stopRepeats() {
        [...held.keys()].forEach(releaseAction);
    }

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || GameHub.isPopupOpen()) {
            return;
        }
        if (event.code === 'KeyP' || event.code === 'Escape') {
            if (!event.repeat) {
                (playing ? pause : play)();
            }
            return;
        }
        const action = KEYS[event.code];
        if (action && playing) {
            event.preventDefault();
            if (!event.repeat) {
                pressAction(action);
            }
        }
    });

    document.addEventListener('keyup', (event) => {
        const action = KEYS[event.code];
        if (action) {
            releaseAction(action);
        }
    });

    document.querySelectorAll('.pad button').forEach((el) => {
        const { action } = el.dataset;
        el.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            pressAction(action);
        });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
            el.addEventListener(type, () => releaseAction(action));
        }
        el.addEventListener('contextmenu', (event) => event.preventDefault());
    });

    // ----- Touching the well: tap to rotate, drag to move, flick to drop -----

    let touch = null;

    // How fast the finger has just been moving down.
    function downSpeed(event) {
        const { trail } = touch;
        trail.push({ y: event.clientY, time: event.timeStamp });
        while (trail.length > 2 && event.timeStamp - trail[0].time > FLICK_MS) {
            trail.shift();
        }
        return (event.clientY - trail[0].y) / Math.max(1, event.timeStamp - trail[0].time);
    }

    wellEl.addEventListener('pointerdown', (event) => {
        if (playing && event.isPrimary && event.button === 0) {
            touch = {
                x: event.clientX,
                y: event.clientY,
                startY: event.clientY,
                trail: [{ y: event.clientY, time: event.timeStamp }],
                moved: false,
            };
            try {
                wellEl.setPointerCapture(event.pointerId);
            } catch {
                // The pointer has already gone. The press still works.
            }
        }
    });

    wellEl.addEventListener('pointermove', (event) => {
        if (!touch || !event.isPrimary || !canAct()) {
            return;
        }
        // A quick flick down is left for the release, which drops the piece.
        if (downSpeed(event) >= FLICK_SPEED) {
            return;
        }
        // A quick flick down is left for the release, which drops the piece.
        const speed = (event.clientY - touch.startY) / Math.max(1, event.timeStamp - touch.startTime);
        if (speed >= FLICK_SPEED) {
            return;
        }
        const side = boardEl.clientWidth / COLS;
        while (Math.abs(event.clientX - touch.x) >= side) {
            const direction = Math.sign(event.clientX - touch.x);
            move(direction);
            touch.x += direction * side;
            touch.y = event.clientY;
            touch.moved = true;
        }
        // Dragging down lowers the piece.
        while (event.clientY - touch.y >= side) {
            touch.y += side;
            touch.moved = true;
            if (stepDown()) {
                game.score++;
            }
        }
    });

    wellEl.addEventListener('pointerup', (event) => {
        if (!touch || !event.isPrimary) {
            return;
        }
        const { startY, moved } = touch;
        const speed = downSpeed(event);
        const distance = event.clientY - startY;
        touch = null;
        if (distance > boardEl.clientWidth / 5 && speed >= FLICK_SPEED) {
            hardDrop();
        } else if (!moved && Math.abs(distance) < 15) {
            rotate(1);
        }
    });

    wellEl.addEventListener('pointercancel', () => {
        touch = null;
    });

    // ----- Setup -----

    coverEl.addEventListener('click', play);
    pauseEl.addEventListener('click', pause);
    holdButtonEl.addEventListener('click', () => {
        hold();
        holdButtonEl.blur();
    });
    byId('new-game').addEventListener('click', () => {
        newGame();
        play();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            pause();
        }
    });
    window.addEventListener('blur', pause);
    window.addEventListener('pagehide', pause);
    new ResizeObserver(draw).observe(wellEl);

    const saved = GameHub.load(NAME);
    best = Number.isInteger(saved.best) ? saved.best : 0;
    if (canRestore(saved.game)) {
        ({ game } = saved);
        showCover('Resume', 'Your last game');
        draw();
    } else {
        newGame();
    }
})();
