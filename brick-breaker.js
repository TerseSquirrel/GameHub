(() => {
    'use strict';

    const NAME = 'brick-breaker';

    // The stage in its own units, whatever its size on the page. Speeds are in
    // units per second.
    const WIDTH = 300;
    const HEIGHT = 400;
    const COLS = 10;
    const BRICK_WIDTH = WIDTH / COLS;
    const BRICK_HEIGHT = 15;
    const BRICKS_TOP = 36;

    const PADDLE_Y = 372;
    const PADDLE_HEIGHT = 9;
    const PADDLE_WIDTH = 56;
    const WIDE_PADDLE_WIDTH = 88;
    const PADDLE_SPEED = 360;
    const WIDE_MS = 15000;

    const BALL_RADIUS = 4.5;
    const START_SPEED = 250;
    const LEVEL_SPEED = 9;
    // Added each time the layouts start again.
    const ROUND_SPEED = 20;
    const TOP_SPEED = 460;
    // The ball moves no further than this at once, so it can't skip past a brick.
    const LONGEST_MOVE = 1.5;
    // The steepest lean the paddle gives the ball, in degrees from straight up.
    // Bricks and walls never change the lean, so the ball is never nearly level.
    const MAX_LEAN = 60;
    // A little luck in each bounce, so that no path repeats forever.
    const LEAN_LUCK = 2;
    const LAUNCH_LEAN = 20;
    const EXTRA_BALL_LEAN = 32;
    // Play starts gently after a pause, to give time to find the ball.
    const SLOW_START_MS = 900;
    const SLOW_START_RATE = 0.35;

    const START_LIVES = 3;
    const MAX_LIVES = 5;
    const MAX_BALLS = 5;
    const HIT_SCORE = 10;
    const DROP_SCORE = 50;
    const LEVEL_SCORE = 100;

    const DROP_CHANCE = 0.14;
    const DROP_SPEED = 95;
    const DROP_WIDTH = 32;
    const DROP_HEIGHT = 17;
    const DROPS = {
        wide: { weight: 45, color: '#8fd3a8', text: 'Wider paddle' },
        balls: { weight: 45, color: '#f3d9a4', text: 'Extra balls' },
        life: { weight: 10, color: '#ffb3bb', text: 'Extra life' },
    };

    const FADE_MS = 200;
    const NOTE_MS = 1200;
    const POPUP_DELAY_MS = 500;
    // Touches that move less than this many pixels are taps.
    const TAP_DISTANCE = 10;
    // The paddle moves a little further than the finger, to save reaching.
    const DRAG_RATE = 1.25;

    const ROW_COLORS = ['#e0606c', '#e88b3a', '#e8c33a', '#5fb878', '#4d9fd8', '#a77bd8'];
    const TOUGH_COLOR = '#93a4b5';

    // o is an ordinary brick, X is a tough one that takes two hits.
    const LAYOUTS = [
        [
            'oooooooooo',
            'oooooooooo',
            'oooooooooo',
            'oooooooooo',
        ],
        [
            'o.o.o.o.o.',
            '.o.o.o.o.o',
            'o.o.o.o.o.',
            '.o.o.o.o.o',
            'o.o.o.o.o.',
            '.X.X.X.X.X',
        ],
        [
            '....oo....',
            '...oooo...',
            '..oooooo..',
            '.oooXXooo.',
            'oooXXXXooo',
        ],
        [
            'oo..oo..oo',
            'oo..oo..oo',
            'oo..XX..oo',
            'oo..XX..oo',
            'oo..oo..oo',
            'oo..oo..oo',
            'XX..oo..XX',
        ],
        [
            '....oo....',
            '...oXXo...',
            '..oX..Xo..',
            '.oX.oo.Xo.',
            '.oX.oo.Xo.',
            '..oX..Xo..',
            '...oXXo...',
            '....oo....',
        ],
        [
            '.ooo..ooo.',
            'oXXooooXXo',
            'oXooooooXo',
            'oooooooooo',
            '.oooooooo.',
            '..oooooo..',
            '...oooo...',
            '....XX....',
        ],
        [
            'XXXXXXXXXX',
            'X........X',
            'X.oooooo.X',
            'X.o....o.X',
            'X.o.oo.o.X',
            'X.oooooo.X',
            'X........X',
            'XXXX..XXXX',
        ],
        [
            'oo......oo',
            'ooo......o',
            'XXoo......',
            '.XXoo.....',
            '..XXoo....',
            '...XXoo...',
            '....XXoo..',
            'o....XXooo',
            'oo....XXoo',
        ],
        [
            'oooooooooo',
            '..........',
            'XXXXooXXXX',
            '..........',
            'oooooooooo',
            '..........',
            'ooXXXXXXoo',
            '..........',
            'oooooooooo',
        ],
        [
            'oXoXooXoXo',
            'oooooooooo',
            'XXooXXooXX',
            'oooooooooo',
            'ooXXooXXoo',
            'oooooooooo',
            'XoXoXXoXoX',
        ],
    ];

    const byId = (id) => document.getElementById(id);
    const stageEl = byId('stage');
    const boardEl = byId('board');
    const promptText = window.matchMedia('(hover: none)').matches
        ? 'Tap to launch' : 'Click or press Space to launch';

    // The game, all of it plain data so that it can be saved:
    //   level, lives, score, over
    //   bricks    hits left for each square of the layout, 0 when empty
    //   paddle    the x of its middle
    //   wideLeft  milliseconds the paddle stays wide
    //   waiting   the ball is on the paddle, to be launched
    //   balls     { x, y, vx, vy }
    //   drops     { type, x, y }, falling power-ups
    let game = null;
    let best = 0;
    let slowLeft = 0;
    // Only for show: broken bricks fading out, and words about a power-up.
    let fading = [];
    let note = null;

    // ----- Levels -----

    const layoutOf = (level) => LAYOUTS[(level - 1) % LAYOUTS.length];

    const fullBricks = (level) => (
        layoutOf(level).flatMap((row) => [...row].map((mark) => '.oX'.indexOf(mark)))
    );

    const speedNow = () => Math.min(TOP_SPEED, START_SPEED + (game.level - 1) * LEVEL_SPEED
        + Math.floor((game.level - 1) / LAYOUTS.length) * ROUND_SPEED);

    const brickLeft = (index) => (index % COLS) * BRICK_WIDTH;
    const brickTop = (index) => BRICKS_TOP + Math.floor(index / COLS) * BRICK_HEIGHT;

    function startLevel(level) {
        game.level = level;
        game.bricks = fullBricks(level);
        holdBall();
    }

    // Puts a single ball on the paddle, ready to launch.
    function holdBall() {
        game.waiting = true;
        game.wideLeft = 0;
        game.drops = [];
        game.balls = [{ x: 0, y: 0, vx: 0, vy: 0 }];
        slowLeft = 0;
        followPaddle();
    }

    // ----- Paddle -----

    const paddleWidth = () => (game.wideLeft > 0 ? WIDE_PADDLE_WIDTH : PADDLE_WIDTH);

    function movePaddle(x) {
        const half = paddleWidth() / 2;
        game.paddle = Math.min(WIDTH - half, Math.max(half, x));
        followPaddle();
    }

    function followPaddle() {
        if (game.waiting) {
            game.balls[0].x = game.paddle;
            game.balls[0].y = PADDLE_Y - BALL_RADIUS;
        }
    }

    // Sends a ball up, leaning some degrees right of straight up.
    function sendUp(ball, lean) {
        const angle = lean * Math.PI / 180;
        ball.vx = Math.sin(angle) * speedNow();
        ball.vy = -Math.cos(angle) * speedNow();
    }

    function launch() {
        if (loop.isPlaying() && game.waiting) {
            game.waiting = false;
            sendUp(game.balls[0], Math.random() < 0.5 ? -LAUNCH_LEAN : LAUNCH_LEAN);
        }
    }

    function bounceOffPaddle(ball) {
        const reach = paddleWidth() / 2 + BALL_RADIUS;
        const offset = (ball.x - game.paddle) / reach;
        if (ball.vy <= 0 || Math.abs(offset) >= 1
            || ball.y + BALL_RADIUS < PADDLE_Y || ball.y > PADDLE_Y + PADDLE_HEIGHT) {
            return;
        }
        ball.y = PADDLE_Y - BALL_RADIUS;
        const luck = (Math.random() * 2 - 1) * LEAN_LUCK;
        sendUp(ball, Math.max(-MAX_LEAN, Math.min(MAX_LEAN, offset * MAX_LEAN + luck)));
    }

    // ----- Bricks -----

    // The nearest brick the ball overlaps, or -1.
    function brickAt({ x, y }) {
        const firstCol = Math.max(0, Math.floor((x - BALL_RADIUS) / BRICK_WIDTH));
        const lastCol = Math.min(COLS - 1, Math.floor((x + BALL_RADIUS) / BRICK_WIDTH));
        const firstRow = Math.max(0, Math.floor((y - BALL_RADIUS - BRICKS_TOP) / BRICK_HEIGHT));
        const lastRow = Math.floor((y + BALL_RADIUS - BRICKS_TOP) / BRICK_HEIGHT);
        let found = -1;
        let nearest = BALL_RADIUS;
        for (let row = firstRow; row <= lastRow; row++) {
            for (let col = firstCol; col <= lastCol; col++) {
                const index = row * COLS + col;
                if (game.bricks[index]) {
                    const left = brickLeft(index);
                    const top = brickTop(index);
                    const distance = Math.hypot(
                        x - Math.min(left + BRICK_WIDTH, Math.max(left, x)),
                        y - Math.min(top + BRICK_HEIGHT, Math.max(top, y)),
                    );
                    if (distance < nearest) {
                        nearest = distance;
                        found = index;
                    }
                }
            }
        }
        return found;
    }

    function hitBrick(index) {
        game.score += HIT_SCORE;
        game.bricks[index]--;
        if (!game.bricks[index]) {
            fading.push({ index, left: FADE_MS });
            if (Math.random() < DROP_CHANCE) {
                game.drops.push({
                    type: randomDrop(),
                    x: brickLeft(index) + BRICK_WIDTH / 2,
                    y: brickTop(index) + BRICK_HEIGHT / 2,
                });
            }
        }
    }

    // ----- Power-ups -----

    function randomDrop() {
        const types = Object.keys(DROPS);
        let pick = Math.random() * types.reduce((sum, type) => sum + DROPS[type].weight, 0);
        return types.find((type) => (pick -= DROPS[type].weight) < 0) || types[0];
    }

    function takeDrop({ type }) {
        game.score += DROP_SCORE;
        note = { text: DROPS[type].text, left: NOTE_MS };
        if (type === 'wide') {
            game.wideLeft = WIDE_MS;
            movePaddle(game.paddle);
        } else if (type === 'life') {
            game.lives = Math.min(MAX_LIVES, game.lives + 1);
        } else {
            for (const lean of [-EXTRA_BALL_LEAN, EXTRA_BALL_LEAN]) {
                if (game.balls.length < MAX_BALLS) {
                    const ball = { x: game.paddle, y: PADDLE_Y - BALL_RADIUS };
                    sendUp(ball, lean);
                    game.balls.push(ball);
                }
            }
        }
    }

    function moveDrops(seconds) {
        const caught = [];
        game.drops = game.drops.filter((drop) => {
            drop.y += DROP_SPEED * seconds;
            if (Math.abs(drop.x - game.paddle) < (paddleWidth() + DROP_WIDTH) / 2
                && drop.y + DROP_HEIGHT / 2 > PADDLE_Y
                && drop.y - DROP_HEIGHT / 2 < PADDLE_Y + PADDLE_HEIGHT) {
                caught.push(drop);
                return false;
            }
            return drop.y - DROP_HEIGHT / 2 < HEIGHT;
        });
        caught.forEach(takeDrop);
    }

    // ----- Moving the ball -----

    // Moves across and then down, so that each bounce turns only one of them.
    function moveBall(ball, seconds) {
        for (const [place, speed, end] of [['x', 'vx', WIDTH], ['y', 'vy', Infinity]]) {
            const before = ball[place];
            ball[place] += ball[speed] * seconds;
            if (ball[place] < BALL_RADIUS) {
                ball[place] = BALL_RADIUS;
                ball[speed] = Math.abs(ball[speed]);
            } else if (ball[place] > end - BALL_RADIUS) {
                ball[place] = end - BALL_RADIUS;
                ball[speed] = -Math.abs(ball[speed]);
            }
            const brick = brickAt(ball);
            if (brick >= 0) {
                ball[place] = before;
                ball[speed] = -ball[speed];
                hitBrick(brick);
            }
        }
        bounceOffPaddle(ball);
    }

    function step(seconds) {
        for (const ball of game.balls) {
            moveBall(ball, seconds);
        }
        if (game.bricks.every((hits) => !hits)) {
            game.score += LEVEL_SCORE * game.level;
            startLevel(game.level + 1);
            save();
            return;
        }
        game.balls = game.balls.filter((ball) => ball.y - BALL_RADIUS < HEIGHT);
        if (!game.balls.length) {
            loseLife();
            return;
        }
        moveDrops(seconds);
        if (game.wideLeft > 0) {
            game.wideLeft = Math.max(0, game.wideLeft - seconds * 1000);
        }
    }

    function loseLife() {
        game.lives--;
        if (game.lives > 0) {
            holdBall();
            save();
        } else {
            gameOver();
        }
    }

    // ----- Playing and pausing -----

    function update(elapsed) {
        fading = fading.filter((brick) => (brick.left -= elapsed) > 0);
        if (note && (note.left -= elapsed) <= 0) {
            note = null;
        }
        const seconds = elapsed / 1000;
        const steps = Math.ceil(Math.max(1, TOP_SPEED * seconds / LONGEST_MOVE));
        const direction = Number(keys.has('right')) - Number(keys.has('left'));
        const rate = slowLeft > 0 ? SLOW_START_RATE : 1;
        for (let i = 0; i < steps && !game.over; i++) {
            if (direction) {
                movePaddle(game.paddle + direction * PADDLE_SPEED * seconds / steps);
            }
            if (!game.waiting) {
                step(seconds * rate / steps);
            }
        }
        slowLeft = Math.max(0, slowLeft - elapsed);
    }

    function onPause() {
        keys.clear();
        touches.clear();
        slowLeft = SLOW_START_MS;
        save();
    }

    function gameOver() {
        loop.stop();
        keys.clear();
        touches.clear();
        game.over = true;
        game.drops = [];
        const isBest = game.score > best;
        best = Math.max(best, game.score);
        save();
        GameHub.showPopup({
            title: 'Game Over',
            message: `You scored ${game.score} and reached level ${game.level}.${isBest ? ' That is your best yet!' : ''}`,
            lost: !isBest,
            buttons: [{ label: 'New Game', onClick: () => { newGame(); loop.play(); } }],
            delay: POPUP_DELAY_MS,
        });
    }

    function newGame() {
        GameHub.hidePopup();
        // A game given up on still counts toward the best score.
        best = Math.max(best, game ? game.score : 0);
        fading = [];
        note = null;
        game = {
            level: 1, lives: START_LIVES, score: 0, paddle: WIDTH / 2, over: false,
        };
        startLevel(1);
        loop.wait('Play');
        draw();
        save();
    }

    function save() {
        GameHub.save(NAME, { game, best });
    }

    function canRestore(saved) {
        const between = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
        const whole = (value, low, high = Infinity) => Number.isInteger(value) && value >= low && value <= high;
        if (!saved || saved.over || !whole(saved.level, 1) || !whole(saved.lives, 1, MAX_LIVES)
            || !whole(saved.score, 0) || !between(saved.paddle, 0, WIDTH)
            || !between(saved.wideLeft, 0, WIDE_MS) || typeof saved.waiting !== 'boolean') {
            return false;
        }
        const full = fullBricks(saved.level);
        const isBall = (ball) => Boolean(ball) && between(ball.x, 0, WIDTH) && between(ball.y, 0, HEIGHT + BALL_RADIUS)
            && between(ball.vx, -TOP_SPEED, TOP_SPEED)
            && (saved.waiting || between(Math.abs(ball.vy), START_SPEED / 3, TOP_SPEED));
        const isDrop = (drop) => Boolean(drop) && Object.hasOwn(DROPS, drop.type)
            && between(drop.x, 0, WIDTH) && between(drop.y, 0, HEIGHT + DROP_HEIGHT);
        return Array.isArray(saved.bricks) && saved.bricks.length === full.length
            && saved.bricks.every((hits, i) => whole(hits, 0, full[i])) && saved.bricks.some(Boolean)
            && Array.isArray(saved.balls) && saved.balls.length > 0 && saved.balls.length <= MAX_BALLS
            && (!saved.waiting || saved.balls.length === 1) && saved.balls.every(isBall)
            && Array.isArray(saved.drops) && saved.drops.every(isDrop);
    }

    // ----- Drawing -----

    function drawBrick(context, index, hits) {
        const x = brickLeft(index) + 1;
        const y = brickTop(index) + 1;
        const width = BRICK_WIDTH - 2;
        const height = BRICK_HEIGHT - 2;
        const row = Math.floor(index / COLS);
        const tough = layoutOf(game.level)[row][index % COLS] === 'X';
        context.fillStyle = tough ? TOUGH_COLOR : ROW_COLORS[row % ROW_COLORS.length];
        context.fillRect(x, y, width, height);
        context.fillStyle = 'rgba(255, 255, 255, 0.3)';
        context.fillRect(x, y, width, 2);
        context.fillStyle = 'rgba(0, 0, 0, 0.25)';
        context.fillRect(x, y + height - 2, width, 2);
        if (!tough) {
            return;
        }
        // Tough bricks have a plate, which cracks at the first hit.
        context.strokeStyle = '#2b3743';
        context.beginPath();
        if (hits > 1) {
            context.lineWidth = 1.5;
            context.rect(x + 3.5, y + 3, width - 7, height - 6);
        } else {
            context.lineWidth = 1.8;
            context.moveTo(x + 9, y);
            context.lineTo(x + 13, y + 5);
            context.lineTo(x + 10, y + 8);
            context.lineTo(x + 15, y + height);
            context.moveTo(x + 13, y + 5);
            context.lineTo(x + 20, y + 4);
            context.lineTo(x + 24, y);
            context.moveTo(x + 10, y + 8);
            context.lineTo(x + 3, y + 10);
        }
        context.stroke();
    }

    // A thick line with round ends.
    function drawBar(context, x, y, width, height, color) {
        context.strokeStyle = color;
        context.lineWidth = height;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(x - (width - height) / 2, y);
        context.lineTo(x + (width - height) / 2, y);
        context.stroke();
        context.lineCap = 'butt';
    }

    function drawDrop(context, { type, x, y }) {
        drawBar(context, x, y, DROP_WIDTH, DROP_HEIGHT, '#ffffff');
        drawBar(context, x, y, DROP_WIDTH - 2.5, DROP_HEIGHT - 2.5, DROPS[type].color);
        context.fillStyle = '#17212b';
        context.strokeStyle = '#17212b';
        context.lineWidth = 2;
        context.beginPath();
        if (type === 'wide') {
            context.moveTo(x - 10, y);
            context.lineTo(x + 10, y);
            for (const side of [-1, 1]) {
                context.moveTo(x + side * 6, y - 4);
                context.lineTo(x + side * 10.5, y);
                context.lineTo(x + side * 6, y + 4);
            }
            context.stroke();
        } else if (type === 'balls') {
            for (const side of [-1, 0, 1]) {
                context.moveTo(x + side * 8 + 3, y);
                context.arc(x + side * 8, y, 3, 0, Math.PI * 2);
            }
            context.fill();
        } else {
            context.fillStyle = '#c0202f';
            context.moveTo(x, y + 6);
            context.bezierCurveTo(x - 12, y - 2, x - 5, y - 9, x, y - 3);
            context.bezierCurveTo(x + 5, y - 9, x + 12, y - 2, x, y + 6);
            context.fill();
        }
    }

    function drawPaddle(context) {
        const width = paddleWidth();
        const middle = PADDLE_Y + PADDLE_HEIGHT / 2;
        drawBar(context, game.paddle, middle, width, PADDLE_HEIGHT, '#b0c4de');
        // The stripe shrinks as a wide paddle runs out.
        if (game.wideLeft > 0) {
            const left = Math.max(3, (width - 12) * game.wideLeft / WIDE_MS);
            drawBar(context, game.paddle, middle, left, 3, '#285f96');
        }
    }

    function drawText(context, text, y, size) {
        context.font = `bold ${size}px 'Segoe UI', Tahoma, sans-serif`;
        context.textAlign = 'center';
        context.fillStyle = '#ffffff';
        context.fillText(text, WIDTH / 2, y);
    }

    function draw() {
        const { context, width } = Arcade.prepare(boardEl);
        context.scale(width / WIDTH, width / WIDTH);
        game.bricks.forEach((hits, index) => {
            if (hits) {
                drawBrick(context, index, hits);
            }
        });
        fading.forEach(({ index, left }) => {
            context.fillStyle = `rgba(255, 255, 255, ${0.7 * left / FADE_MS})`;
            context.fillRect(brickLeft(index) + 1, brickTop(index) + 1, BRICK_WIDTH - 2, BRICK_HEIGHT - 2);
        });
        drawPaddle(context);
        game.drops.forEach((drop) => drawDrop(context, drop));
        context.fillStyle = '#ffffff';
        game.balls.forEach(({ x, y }) => {
            context.beginPath();
            context.arc(x, y, BALL_RADIUS, 0, Math.PI * 2);
            context.fill();
        });
        if (loop.isPlaying()) {
            if (game.waiting) {
                drawText(context, `Level ${game.level}`, 260, 24);
                drawText(context, promptText, 286, 14);
            } else if (note) {
                drawText(context, note.text, 286, 14);
            }
        }
        byId('score').textContent = game.score;
        byId('best').textContent = Math.max(best, game.score);
        byId('level').textContent = game.level;
        byId('lives').textContent = game.lives;
    }

    // ----- Keys -----

    const KEYS = {
        ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    };
    // The directions being held.
    const keys = new Set();

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || !loop.isPlaying()) {
            return;
        }
        if (KEYS[event.code]) {
            event.preventDefault();
            keys.add(KEYS[event.code]);
        } else if (event.code === 'Space') {
            event.preventDefault();
            if (!event.repeat) {
                launch();
            }
        }
    });

    document.addEventListener('keyup', (event) => {
        keys.delete(KEYS[event.code]);
    });

    // ----- Mouse and touch -----

    const unitsPerPixel = () => WIDTH / boardEl.clientWidth;

    document.addEventListener('pointermove', (event) => {
        if (event.pointerType === 'mouse' && loop.isPlaying()) {
            const { left } = boardEl.getBoundingClientRect();
            movePaddle((event.clientX - left) * unitsPerPixel());
        }
    });

    // Fingers on the stage or the strip, by pointer: { x, startX, startY, moved }.
    const touches = new Map();

    for (const el of [stageEl, byId('strip')]) {
        el.addEventListener('pointerdown', (event) => {
            if (!loop.isPlaying() || event.button !== 0) {
                return;
            }
            if (event.pointerType === 'mouse') {
                launch();
                return;
            }
            touches.set(event.pointerId, {
                x: event.clientX, startX: event.clientX, startY: event.clientY, moved: false,
            });
            try {
                el.setPointerCapture(event.pointerId);
            } catch {
                // The pointer has already gone. The press still works.
            }
        });

        el.addEventListener('pointermove', (event) => {
            const touch = touches.get(event.pointerId);
            if (!touch || !loop.isPlaying()) {
                return;
            }
            movePaddle(game.paddle + (event.clientX - touch.x) * unitsPerPixel() * DRAG_RATE);
            touch.x = event.clientX;
            if (Math.hypot(event.clientX - touch.startX, event.clientY - touch.startY) > TAP_DISTANCE) {
                touch.moved = true;
            }
        });

        el.addEventListener('pointerup', (event) => {
            const touch = touches.get(event.pointerId);
            touches.delete(event.pointerId);
            if (touch && !touch.moved) {
                launch();
            }
        });

        el.addEventListener('pointercancel', (event) => touches.delete(event.pointerId));
        el.addEventListener('contextmenu', (event) => event.preventDefault());
    }

    // ----- Setup -----

    const loop = Arcade.createLoop({ update, draw, onPause });

    byId('new-game').addEventListener('click', () => {
        newGame();
        loop.play();
    });
    new ResizeObserver(draw).observe(stageEl);

    const saved = GameHub.load(NAME);
    best = Number.isInteger(saved.best) && saved.best > 0 ? saved.best : 0;
    if (canRestore(saved.game)) {
        ({ game } = saved);
        slowLeft = SLOW_START_MS;
        movePaddle(game.paddle);
        loop.wait('Resume', 'Your last game');
        draw();
    } else {
        newGame();
    }
})();
