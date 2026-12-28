(() => {
    'use strict';

    const NAME = 'snake';
    const SIZE = 18;
    const START_LENGTH = 3;

    // Milliseconds to cross one square at the start of a game.
    const LEVELS = { slow: 200, normal: 140, fast: 100 };
    // A long snake takes this share of that time. Each bite closes some of the gap.
    const FASTEST = 0.65;
    const SPEED_UP = 0.98;

    const DIRECTIONS = {
        up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1],
    };
    const OPPOSITES = {
        up: 'down', down: 'up', left: 'right', right: 'left',
    };
    const KEYS = {
        ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    };
    const MAX_TURNS = 2;
    // How far a finger moves to turn the snake, in pixels.
    const SWIPE_DISTANCE = 18;
    const FOOD_GROW_MS = 180;
    const POPUP_DELAY_MS = 700;

    const COLORS = {
        square: 'rgba(255, 255, 255, 0.035)',
        food: '#e5404d',
        foodShine: '#ff9aa0',
        foodGlow: 'rgba(229, 64, 77, 0.22)',
        stem: '#a9784a',
        leaf: '#8fd08a',
        tongue: '#ff7b86',
        eye: '#ffffff',
        pupil: '#17212b',
        alive: { edge: '#28683a', body: '#4fae5a', shine: '#83d383', head: '#69c56b' },
        dead: { edge: '#4a5863', body: '#7f909d', shine: '#a3b1bb', head: '#94a4b0' },
    };

    const byId = (id) => document.getElementById(id);
    const canvasEl = byId('canvas');
    const levelEl = byId('level');

    // The game, all of it plain data so that it can be saved:
    //   cells     the snake's squares from head to tail, as row * SIZE + column
    //   left      the square the tail is leaving, or -1 if the snake just grew
    //   food      its square, or -1 once the board is full
    //   progress  how far the snake has moved into its squares, from 0 to 1
    //   moved     whether it has taken a step yet
    //   over
    let game = null;
    let level = 'normal';
    let best = { slow: 0, normal: 0, fast: 0 };
    // Turns waiting for the snake to reach the middle of a square.
    let turns = [];
    let foodAge = 0;

    // ----- Rules -----

    const score = () => game.cells.length - START_LENGTH;

    const stepTime = () => LEVELS[level] * (FASTEST + (1 - FASTEST) * SPEED_UP ** score());

    // The next square in a direction, or -1 past the edge.
    function neighbor(cell, direction) {
        const [down, right] = DIRECTIONS[direction];
        const row = Math.floor(cell / SIZE) + down;
        const col = (cell % SIZE) + right;
        return row >= 0 && row < SIZE && col >= 0 && col < SIZE ? row * SIZE + col : -1;
    }

    const directionBetween = (from, to) => (
        Object.keys(DIRECTIONS).find((direction) => neighbor(from, direction) === to)
    );

    const heading = () => directionBetween(game.cells[1], game.cells[0]);

    function placeFood() {
        const taken = new Set(game.cells);
        const free = [];
        for (let cell = 0; cell < SIZE * SIZE; cell++) {
            if (!taken.has(cell)) {
                free.push(cell);
            }
        }
        game.food = free.length ? free[Math.floor(Math.random() * free.length)] : -1;
        foodAge = 0;
    }

    function step() {
        const next = neighbor(game.cells[0], turns.shift() || heading());
        // The tail's square is free, because the tail moves out as the head moves in.
        if (next < 0 || game.cells.slice(0, -1).includes(next)) {
            endGame(false);
            return;
        }
        game.moved = true;
        game.cells.unshift(next);
        if (next !== game.food) {
            game.left = game.cells.pop();
            return;
        }
        game.left = -1;
        placeFood();
        if (game.food < 0) {
            endGame(true);
        }
    }

    function update(elapsed) {
        foodAge += elapsed;
        game.progress += elapsed / stepTime();
        while (game.progress >= 1 && !game.over) {
            game.progress -= 1;
            step();
        }
    }

    // Turns the snake, starting the game first if it is waiting.
    function steer(direction) {
        if (!loop.isPlaying()) {
            if (!game.moved && direction === OPPOSITES[heading()]) {
                turnAround();
            }
            loop.play();
        }
        const facing = turns.length ? turns[turns.length - 1] : heading();
        if (loop.isPlaying() && turns.length < MAX_TURNS
            && direction !== facing && direction !== OPPOSITES[facing]) {
            turns.push(direction);
        }
    }

    // Lets a new game start in any direction.
    function turnAround() {
        const front = neighbor(game.cells[0], heading());
        game.cells.reverse();
        game.left = front;
    }

    // ----- Playing and pausing -----

    // Returns whether this game is the best so far at its speed.
    function keepBest() {
        const isBest = score() > best[level];
        best[level] = Math.max(best[level], score());
        return isBest;
    }

    function endGame(won) {
        loop.stop();
        game.over = true;
        game.progress = 1;
        turns = [];
        const isBest = keepBest();
        save();
        const praise = isBest ? ' That is your best yet!' : '';
        GameHub.showPopup({
            title: won ? 'You Win!' : 'Game Over',
            message: won
                ? `You filled the whole board and scored ${score()}!${praise}`
                : `You scored ${score()}.${praise}`,
            lost: !won && !isBest,
            buttons: [{ label: 'New Game', onClick: playNewGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    function newGame() {
        GameHub.hidePopup();
        const middle = Math.floor(SIZE / 2) * SIZE + Math.floor(SIZE / 2);
        game = {
            cells: Array.from({ length: START_LENGTH }, (_, i) => middle - i),
            left: middle - START_LENGTH,
            food: -1,
            progress: 0,
            moved: false,
            over: false,
        };
        turns = [];
        placeFood();
        loop.wait('Play');
        draw();
        save();
    }

    function playNewGame() {
        // The best still counts if a game is given up.
        keepBest();
        newGame();
        loop.play();
    }

    function save() {
        GameHub.save(NAME, { game, level, best });
    }

    function onPause() {
        turns = [];
        save();
    }

    function canRestore(saved) {
        const isCell = (cell) => Number.isInteger(cell) && cell >= 0 && cell < SIZE * SIZE;
        const touches = (a, b) => directionBetween(a, b) !== undefined;
        if (!saved || saved.over || !saved.moved || !Array.isArray(saved.cells)) {
            return false;
        }
        const { cells, left, food, progress } = saved;
        return cells.length >= START_LENGTH && cells.every(isCell)
            && new Set(cells).size === cells.length
            && cells.every((cell, i) => i === 0 || touches(cell, cells[i - 1]))
            && (left === -1 || (isCell(left) && touches(left, cells[cells.length - 1])))
            && isCell(food) && !cells.includes(food)
            && typeof progress === 'number' && progress >= 0 && progress <= 1;
    }

    // ----- Drawing, with a square one unit wide -----

    const centerOf = (cell) => ({ x: (cell % SIZE) + 0.5, y: Math.floor(cell / SIZE) + 0.5 });

    const between = (a, b, share) => ({ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share });

    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

    // Points close together along the snake from head to tail, rounding its corners.
    function snakeLine() {
        const { cells, left, progress } = game;
        const middles = cells.map(centerOf);
        const tail = middles[middles.length - 1];
        middles[0] = between(middles[1], middles[0], progress);
        if (left >= 0) {
            middles.push(between(centerOf(left), tail, progress));
        }
        const line = [middles[0]];
        for (let i = 1; i < middles.length - 1; i++) {
            const corner = middles[i];
            const reach = (other) => {
                const length = distance(corner, other);
                return length ? between(corner, other, Math.min(0.5, length) / length) : corner;
            };
            const start = reach(middles[i - 1]);
            const end = reach(middles[i + 1]);
            for (let share = 0; share <= 1; share += 0.25) {
                line.push(between(between(start, corner, share), between(corner, end, share), share));
            }
        }
        line.push(middles[middles.length - 1]);
        return line;
    }

    // Draws along the snake, narrowing over the last squares of its tail.
    function strokeSnake(context, line, color, width) {
        const TAPER = 2.5;
        context.strokeStyle = color;
        let fromEnd = 0;
        let i = line.length - 1;
        for (; i > 0 && fromEnd < TAPER; i--) {
            fromEnd += distance(line[i], line[i - 1]);
            context.lineWidth = width * (0.35 + 0.65 * Math.min(1, fromEnd / TAPER));
            context.beginPath();
            context.moveTo(line[i].x, line[i].y);
            context.lineTo(line[i - 1].x, line[i - 1].y);
            context.stroke();
        }
        context.lineWidth = width;
        context.beginPath();
        context.moveTo(line[i].x, line[i].y);
        for (; i >= 0; i--) {
            context.lineTo(line[i].x, line[i].y);
        }
        context.stroke();
    }

    function fillCircle(context, x, y, radius, color) {
        context.fillStyle = color;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
    }

    // The way the head points, swinging round during the first half of a turn.
    function headAngle() {
        const { cells, progress } = game;
        const angleOf = (from, to) => {
            const [down, right] = DIRECTIONS[directionBetween(from, to)];
            return Math.atan2(down, right);
        };
        const before = angleOf(cells[2], cells[1]);
        const turn = angleOf(cells[1], cells[0]) - before;
        return before + Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, progress * 2);
    }

    function drawHead(context, { x, y }, colors) {
        context.save();
        context.translate(x, y);
        context.rotate(headAngle());

        if (!game.over) {
            context.strokeStyle = COLORS.tongue;
            context.lineWidth = 0.07;
            context.beginPath();
            context.moveTo(0.4, 0);
            context.lineTo(0.6, 0);
            context.lineTo(0.7, -0.08);
            context.moveTo(0.6, 0);
            context.lineTo(0.7, 0.08);
            context.stroke();
        }

        context.fillStyle = colors.head;
        context.strokeStyle = colors.edge;
        context.lineWidth = 0.07;
        context.beginPath();
        context.ellipse(0.02, 0, 0.5, 0.45, 0, 0, Math.PI * 2);
        context.fill();
        context.stroke();

        for (const side of [-1, 1]) {
            const eyeY = side * 0.21;
            if (game.over && game.food >= 0) {
                context.strokeStyle = COLORS.pupil;
                context.lineWidth = 0.08;
                context.beginPath();
                context.moveTo(0.05, eyeY - 0.1);
                context.lineTo(0.25, eyeY + 0.1);
                context.moveTo(0.25, eyeY - 0.1);
                context.lineTo(0.05, eyeY + 0.1);
                context.stroke();
            } else {
                fillCircle(context, 0.14, eyeY, 0.16, COLORS.eye);
                fillCircle(context, 0.2, eyeY, 0.085, COLORS.pupil);
            }
        }
        context.restore();
    }

    function drawFood(context, cell, size) {
        const { x, y } = centerOf(cell);
        context.save();
        context.translate(x, y);
        context.scale(size, size);
        fillCircle(context, 0, 0, 0.62, COLORS.foodGlow);
        fillCircle(context, -0.13, 0.06, 0.29, COLORS.food);
        fillCircle(context, 0.13, 0.06, 0.29, COLORS.food);
        fillCircle(context, -0.18, -0.03, 0.08, COLORS.foodShine);
        context.strokeStyle = COLORS.stem;
        context.lineWidth = 0.08;
        context.beginPath();
        context.moveTo(0, -0.14);
        context.lineTo(0.04, -0.38);
        context.stroke();
        context.fillStyle = COLORS.leaf;
        context.beginPath();
        context.ellipse(0.19, -0.32, 0.16, 0.08, -0.4, 0, Math.PI * 2);
        context.fill();
        context.restore();
    }

    function drawSquares(context) {
        context.fillStyle = COLORS.square;
        for (let row = 0; row < SIZE; row++) {
            for (let col = row % 2; col < SIZE; col += 2) {
                context.fillRect(col, row, 1, 1);
            }
        }
    }

    function draw() {
        const { context, width } = Arcade.prepare(canvasEl);
        context.scale(width / SIZE, width / SIZE);
        context.lineCap = 'round';
        context.lineJoin = 'round';
        drawSquares(context);

        if (game.food >= 0) {
            drawFood(context, game.food, Math.min(1, foodAge / FOOD_GROW_MS) * 0.5 + 0.5);
        }
        // Food stays in sight until the head reaches it.
        if (game.left < 0 && game.progress < 0.6) {
            drawFood(context, game.cells[0], 1);
        }

        const colors = game.over && game.food >= 0 ? COLORS.dead : COLORS.alive;
        const line = snakeLine();
        strokeSnake(context, line, colors.edge, 0.8);
        strokeSnake(context, line, colors.body, 0.66);
        strokeSnake(context, line, colors.shine, 0.16);
        drawHead(context, line[0], colors);

        byId('score').textContent = score();
        byId('best').textContent = Math.max(best[level], score());
    }

    // ----- Keys -----

    document.addEventListener('keydown', (event) => {
        const direction = KEYS[event.code];
        if (!direction || event.ctrlKey || event.altKey || event.metaKey
            || event.target === levelEl || GameHub.isPopupOpen()) {
            return;
        }
        event.preventDefault();
        if (!event.repeat) {
            steer(direction);
        }
    });

    // ----- Swipes, which can start anywhere but the other controls -----

    // The finger being followed, and where it was when it last steered.
    let finger = null;

    document.addEventListener('pointerdown', (event) => {
        const control = event.target.closest('button, select, a');
        if (event.pointerType === 'mouse' || GameHub.isPopupOpen()
            || (control && control.id !== 'cover')) {
            return;
        }
        finger = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    document.addEventListener('pointermove', (event) => {
        if (!finger || event.pointerId !== finger.id) {
            return;
        }
        const right = event.clientX - finger.x;
        const down = event.clientY - finger.y;
        if (Math.max(Math.abs(right), Math.abs(down)) < SWIPE_DISTANCE) {
            return;
        }
        finger.x = event.clientX;
        finger.y = event.clientY;
        if (Math.abs(right) > Math.abs(down)) {
            steer(right > 0 ? 'right' : 'left');
        } else {
            steer(down > 0 ? 'down' : 'up');
        }
    });

    for (const type of ['pointerup', 'pointercancel']) {
        document.addEventListener(type, (event) => {
            if (finger && event.pointerId === finger.id) {
                finger = null;
            }
        });
    }

    // ----- Setup -----

    const loop = Arcade.createLoop({ update, draw, onPause });

    byId('new-game').addEventListener('click', playNewGame);
    // The snake waits while a speed is being picked.
    levelEl.addEventListener('focus', loop.pause);
    levelEl.addEventListener('change', () => {
        keepBest();
        level = levelEl.value;
        // Otherwise the arrow keys would change the speed again.
        levelEl.blur();
        newGame();
    });
    new ResizeObserver(draw).observe(canvasEl);

    const saved = GameHub.load(NAME);
    if (Object.hasOwn(LEVELS, saved.level)) {
        ({ level } = saved);
    }
    for (const name of Object.keys(LEVELS)) {
        const value = saved.best && saved.best[name];
        best[name] = Number.isInteger(value) && value > 0 ? value : 0;
    }
    levelEl.value = level;
    if (canRestore(saved.game)) {
        ({ game } = saved);
        loop.wait('Resume', 'Your last game');
        draw();
    } else {
        newGame();
    }
})();
