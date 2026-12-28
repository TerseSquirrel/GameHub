(() => {
    'use strict';

    const Rules = globalThis.SnakeArenaRules;
    const {
        SIZE, neighbor, ringOf, closedRings,
    } = Rules;
    const { COLORS, between } = Arena;

    // ----- Computer players -----

    // How often the easy computer doesn't look where it is going.
    const EASY_SLIPS = 0.06;
    // Room to move for this many squares is as good as any amount, or more for a
    // long snake.
    const ENOUGH_ROOM = 80;
    const ROOM_PER_SQUARE = 3;
    // It heads inside this many steps before the walls close.
    const LOOK_AHEAD = { easy: 2, hard: 22 };

    const ALL_DIRS = [0, 1, 2, 3];

    // Steps from a square to every other one, or Infinity where there is no way.
    // freeAt says after how many steps each square is empty.
    function distancesFrom(cell, freeAt, steps) {
        const distances = Array(SIZE * SIZE).fill(Infinity);
        distances[cell] = 0;
        const line = [cell];
        for (const from of line) {
            const distance = distances[from] + 1;
            const closed = closedRings(steps + distance);
            for (const dir of ALL_DIRS) {
                const next = neighbor(from, dir);
                if (next >= 0 && distances[next] === Infinity && freeAt[next] <= distance
                    && ringOf(next) >= closed) {
                    distances[next] = distance;
                    line.push(next);
                }
            }
        }
        return distances;
    }

    // Returns a direction to turn, or null to go straight on.
    function chooseMove(view, seat, level) {
        const {
            players, foods, steps, wait,
        } = Rules.read(view);
        if (wait) {
            return null;
        }
        const isEasy = level === 'easy';
        const me = players[seat];
        // Bodies move out of the way, from the tail on.
        const freeAt = Array(SIZE * SIZE).fill(0);
        for (const { cells } of players) {
            cells.forEach((cell, i) => {
                freeAt[cell] = cells.length - i;
            });
        }
        const next = closedRings(steps + 1);
        const later = closedRings(steps + LOOK_AHEAD[level]);
        const choices = [me.dir, (me.dir + 1) % 4, (me.dir + 3) % 4]
            .map((dir) => ({ dir, cell: neighbor(me.cells[0], dir) }))
            .filter(({ cell }) => cell >= 0 && freeAt[cell] <= 1 && ringOf(cell) >= next);
        if (!choices.length) {
            return null;
        }
        if (isEasy && Math.random() < EASY_SLIPS) {
            const { dir } = choices[Math.floor(Math.random() * choices.length)];
            return dir === me.dir ? null : dir;
        }
        const others = players.filter(({ out }, other) => !out && other !== seat);
        // Squares another head could take at the same time.
        const risky = new Set(others.flatMap(({ cells }) => (
            ALL_DIRS.map((dir) => neighbor(cells[0], dir)))));
        const theirs = isEasy ? [] : others.map(({ cells }) => distancesFrom(cells[0], freeAt, steps));
        const enough = Math.max(ENOUGH_ROOM, me.cells.length * ROOM_PER_SQUARE);
        const ratings = choices.map(({ dir, cell }) => {
            const distances = distancesFrom(cell, freeAt, steps + 1);
            // Squares this snake would get to first.
            const isMine = (square) => distances[square] < Infinity
                && theirs.every((from) => distances[square] < from[square]);
            const nearest = Math.min(SIZE * 2, ...foods
                .filter((food) => ringOf(food) >= later)
                .map((food) => distances[food] + (isEasy || isMine(food) ? 0 : SIZE)));
            const straight = dir === me.dir ? 0.5 : 0;
            const outside = Math.max(0, later - ringOf(cell)) * 30;
            if (isEasy) {
                return straight - nearest - outside;
            }
            const room = distances.reduce((count, _, square) => count + isMine(square), 0);
            return Math.min(room, enough) * 4 + straight - nearest - outside
                - (risky.has(cell) ? 100 : 0);
        });
        const { dir } = choices[ratings.indexOf(Math.max(...ratings))];
        return dir === me.dir ? null : dir;
    }

    // ----- Drawing, with a square one unit wide -----

    const FOOD = {
        body: '#e5404d', shine: '#ff9aa0', glow: 'rgba(229, 64, 77, 0.25)', stem: '#a9784a', leaf: '#8fd08a',
    };
    const TAPER = 2;
    // Rings blink for this many steps before they close.
    const WARNING = 21;

    const centerOf = (cell) => ({ x: (cell % SIZE) + 0.5, y: Math.floor(cell / SIZE) + 0.5 });

    const isMoving = (before, after) => before.cells[0] !== after.cells[0];

    // Points from head to tail, part of the way through a step.
    function pointsOf(before, after, share) {
        const points = after.cells.map(centerOf);
        if (before.cells.length && isMoving(before, after)) {
            points[0] = between(centerOf(before.cells[0]), points[0], share);
            if (before.cells.length === after.cells.length) {
                points.push(between(centerOf(before.cells.at(-1)), points.at(-1), share));
            }
        }
        return points;
    }

    // A line through the points that rounds its corners, less so near a short end.
    function pathOf(points) {
        const path = new Path2D();
        path.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length - 1; i++) {
            const corner = points[i];
            const towards = (other) => {
                const length = Math.hypot(other.x - corner.x, other.y - corner.y);
                return between(corner, other, Math.min(1, 0.5 / (length || 1)));
            };
            const from = towards(points[i - 1]);
            const to = towards(points[i + 1]);
            path.lineTo(from.x, from.y);
            path.quadraticCurveTo(corner.x, corner.y, to.x, to.y);
        }
        path.lineTo(points.at(-1).x, points.at(-1).y);
        return path;
    }

    // Each snake has its own pattern: plain, stripes, spots or a line.
    function drawPattern(context, path, seat, mark) {
        context.save();
        context.strokeStyle = mark;
        if (seat === 1) {
            context.lineCap = 'butt';
            context.lineWidth = 0.6;
            context.setLineDash([0.32, 0.68]);
            context.lineDashOffset = 0.32;
        } else if (seat === 2) {
            context.lineWidth = 0.34;
            context.setLineDash([0, 0.9]);
            context.lineDashOffset = 0.45;
        } else {
            context.lineWidth = seat === 3 ? 0.24 : 0;
        }
        if (seat) {
            context.stroke(path);
        }
        context.restore();
    }

    function drawSnake(context, points, seat) {
        const { body, edge, mark } = COLORS[seat];
        const path = pathOf(points);
        const end = pathOf(points.slice(-TAPER));
        const front = pathOf(points.slice(0, 1 - TAPER));
        for (const [color, width] of [[edge, 0.86], [body, 0.66]]) {
            context.strokeStyle = color;
            context.lineWidth = width;
            context.stroke(front);
            // A thinner tail.
            context.lineWidth = width - 0.2;
            context.stroke(end);
        }
        drawPattern(context, path, seat, mark);
    }

    function drawHead(context, { x, y }, before, after, share, seat) {
        const { body, edge } = COLORS[seat];
        const change = ((after.dir - before.dir + 5) % 4) - 1;
        const angle = (before.dir - 1 + change * Math.min(1, share * 2)) * (Math.PI / 2);
        context.save();
        context.translate(x, y);
        context.rotate(angle);
        context.fillStyle = body;
        context.strokeStyle = edge;
        context.lineWidth = 0.1;
        context.beginPath();
        context.ellipse(0.05, 0, 0.6, 0.53, 0, 0, Math.PI * 2);
        context.fill();
        context.stroke();
        for (const side of [-0.25, 0.25]) {
            fillCircle(context, 0.18, side, 0.19, '#ffffff');
            fillCircle(context, 0.25, side, 0.1, '#17212b');
        }
        context.restore();
    }

    function fillCircle(context, x, y, radius, color) {
        context.fillStyle = color;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
    }

    function drawFood(context, cell) {
        const { x, y } = centerOf(cell);
        context.save();
        context.translate(x, y);
        fillCircle(context, 0, 0, 0.75, FOOD.glow);
        fillCircle(context, 0, 0.05, 0.42, FOOD.body);
        fillCircle(context, -0.14, -0.08, 0.12, FOOD.shine);
        context.strokeStyle = FOOD.stem;
        context.lineWidth = 0.1;
        context.beginPath();
        context.moveTo(0, -0.3);
        context.lineTo(0.05, -0.52);
        context.stroke();
        context.fillStyle = FOOD.leaf;
        context.beginPath();
        context.ellipse(0.23, -0.44, 0.19, 0.1, -0.4, 0, Math.PI * 2);
        context.fill();
        context.restore();
    }

    function drawBoard(context, { steps }) {
        context.fillStyle = 'rgba(255, 255, 255, 0.035)';
        for (let row = 0; row < SIZE; row++) {
            for (let col = row % 2; col < SIZE; col += 2) {
                context.fillRect(col, row, 1, 1);
            }
        }
        const closed = closedRings(steps);
        fillRings(context, 0, closed, '#5f717e');
        context.strokeStyle = '#2f4f4f';
        context.lineWidth = 0.1;
        for (let ring = 1; ring <= closed; ring++) {
            context.strokeRect(ring, ring, SIZE - ring * 2, SIZE - ring * 2);
        }
        // The next one blinks first.
        const isNext = closedRings(steps + WARNING) > closed;
        if (isNext) {
            const isLit = Math.floor(steps / 3) % 2 === 0;
            fillRings(context, closed, closed + 1, isLit ? 'rgba(229, 64, 77, 0.6)' : 'rgba(229, 64, 77, 0.25)');
        }
    }

    function fillRings(context, from, to, color) {
        if (to > from) {
            context.fillStyle = color;
            context.beginPath();
            context.rect(from, from, SIZE - from * 2, SIZE - from * 2);
            context.rect(to, to, SIZE - to * 2, SIZE - to * 2);
            context.fill('evenodd');
        }
    }

    function draw(context, {
        prev, next, share, crashes,
    }) {
        drawBoard(context, next);
        next.foods.forEach((cell) => drawFood(context, cell));
        // Food stays in sight until a head is nearly there.
        if (share < 0.6) {
            const heads = next.players.map(({ cells }) => cells[0]);
            prev.foods.filter((cell) => heads.includes(cell)).forEach((cell) => drawFood(context, cell));
        }
        for (const { seat, cells, age } of crashes) {
            context.globalAlpha = 0.8 * (1 - age);
            drawSnake(context, cells.map(centerOf), seat);
            context.globalAlpha = 1;
        }
        next.players.forEach((after, seat) => {
            if (!after.out) {
                const before = prev.players[seat].out ? after : prev.players[seat];
                const points = pointsOf(before, after, share);
                drawSnake(context, points, seat);
                drawHead(context, points[0], before, after, share, seat);
            }
        });
    }

    // ----- Starting -----

    Arena.createPage({
        name: 'snake-arena',
        rules: Rules,
        body: 'tail',
        draw,
        chooseMove,
    });
})();
