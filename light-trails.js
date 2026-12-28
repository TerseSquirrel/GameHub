(() => {
    'use strict';

    const Rules = globalThis.LightTrailsRules;
    const { SIZE, neighbor } = Rules;
    const { COLORS, between } = Arena;

    // ----- Computer players -----

    // How often the easy computer turns for no reason, and forgets to look.
    const EASY_WANDERS = 0.05;
    const EASY_SLIPS = 0.12;
    // Keeps several hard ones from all doing the same.
    const VARIETY = 2;
    const ALL_DIRS = [0, 1, 2, 3];

    // Steps to every square a rider can still get to, or Infinity.
    function distancesFrom(cell, solid) {
        const distances = Array(SIZE * SIZE).fill(Infinity);
        distances[cell] = 0;
        const line = [cell];
        for (const from of line) {
            for (const dir of ALL_DIRS) {
                const next = neighbor(from, dir);
                if (next >= 0 && distances[next] === Infinity && !solid.has(next)) {
                    distances[next] = distances[from] + 1;
                    line.push(next);
                }
            }
        }
        return distances;
    }

    // How many squares are open ahead.
    function clearAhead(cell, dir, solid) {
        let count = 0;
        for (let next = neighbor(cell, dir); next >= 0 && !solid.has(next); next = neighbor(next, dir)) {
            count++;
        }
        return count;
    }

    // Returns a direction to turn, or null to go straight on.
    function chooseMove(view, seat, level) {
        const { players, wait } = Rules.read(view);
        if (wait) {
            return null;
        }
        const me = players[seat];
        const [head] = me.cells;
        const solid = new Set(players.flatMap(({ cells }) => cells));
        const choices = [me.dir, (me.dir + 1) % 4, (me.dir + 3) % 4]
            .map((dir) => ({ dir, cell: neighbor(head, dir) }))
            .filter(({ cell }) => cell >= 0 && !solid.has(cell));
        const turnTo = (dir) => (dir === undefined || dir === me.dir ? null : dir);
        if (level === 'easy') {
            return turnTo(chooseSimply(me.dir, head, choices, solid));
        }
        const others = players.filter(({ out }, other) => !out && other !== seat)
            .map(({ cells }) => cells[0]);
        const theirs = others.map((cell) => distancesFrom(cell, solid));
        const risky = new Set(others.flatMap((cell) => ALL_DIRS.map((dir) => neighbor(cell, dir))));
        let best = -Infinity;
        let bestDir;
        for (const { dir, cell } of choices) {
            const mine = distancesFrom(cell, solid);
            // Squares each rider would get to first. While they are cut off from each
            // other, only this rider's own room matters.
            let room = 0;
            let ahead = 0;
            for (let square = 0; square < mine.length; square++) {
                const other = Math.min(...theirs.map((distances) => distances[square]));
                room += mine[square] < Infinity ? 1 : 0;
                ahead += mine[square] < other ? 1 : other < mine[square] ? -0.5 : 0;
            }
            // Keeping close to walls and trails leaves the most room for later.
            const beside = ALL_DIRS.filter((side) => {
                const next = neighbor(cell, side);
                return next < 0 || solid.has(next);
            }).length;
            const rating = ahead * 2 + room * 0.5 + beside * 1.5 + (dir === me.dir ? 1 : 0)
                + Math.random() * VARIETY - (risky.has(cell) ? 200 : 0);
            if (rating > best) {
                best = rating;
                bestDir = dir;
            }
        }
        return turnTo(bestDir);
    }

    // Goes straight until something is near, then takes the longer way.
    function chooseSimply(facing, head, choices, solid) {
        const ahead = clearAhead(head, facing, solid);
        const isWandering = ahead > 0 && Math.random() < EASY_WANDERS;
        if ((ahead > 2 && !isWandering) || (ahead > 0 && Math.random() < EASY_SLIPS)) {
            return facing;
        }
        const ways = choices.filter(({ dir }) => !isWandering || dir !== facing)
            .map(({ dir }) => ({ dir, clear: clearAhead(head, dir, solid) }));
        return ways.sort((a, b) => b.clear - a.clear)[0]?.dir;
    }

    // ----- Drawing, with a square one unit wide -----

    const DOTS_EVERY = 4;
    const centerOf = (cell) => ({ x: (cell % SIZE) + 0.5, y: Math.floor(cell / SIZE) + 0.5 });

    // The trail from its start to the rider, part of the way through a step.
    // Starting there keeps its pattern still.
    function trailOf(cells, head) {
        const path = new Path2D();
        const start = centerOf(cells.at(-1));
        path.moveTo(start.x, start.y);
        for (let i = cells.length - 2; i > 0; i--) {
            // Only corners matter.
            if (cells[i - 1] - cells[i] !== cells[i] - cells[i + 1]) {
                const { x, y } = centerOf(cells[i]);
                path.lineTo(x, y);
            }
        }
        path.lineTo(head.x, head.y);
        return path;
    }

    function drawTrail(context, path, seat) {
        const { body, edge, mark } = COLORS[seat];
        context.save();
        for (const [color, width] of [[edge, 0.84], [body, 0.62]]) {
            context.strokeStyle = color;
            context.lineWidth = width;
            context.stroke(path);
        }
        // Each trail has its own pattern: plain, stripes, spots or a line.
        context.strokeStyle = mark;
        if (seat === 1) {
            context.lineCap = 'butt';
            context.lineWidth = 0.6;
            context.setLineDash([0.4, 0.9]);
        } else if (seat === 2) {
            context.lineWidth = 0.34;
            context.setLineDash([0, 1.1]);
        } else {
            context.lineWidth = 0.24;
        }
        if (seat) {
            context.stroke(path);
        }
        context.restore();
    }

    // A dart that points the way it is going.
    function drawRider(context, { x, y }, before, after, share, seat) {
        const change = ((after.dir - before.dir + 5) % 4) - 1;
        const angle = (before.dir - 1 + change * Math.min(1, share * 2)) * (Math.PI / 2);
        context.save();
        context.translate(x, y);
        context.rotate(angle);
        context.fillStyle = COLORS[seat].body;
        context.strokeStyle = '#17212b';
        context.lineWidth = 0.18;
        context.beginPath();
        context.moveTo(0.95, 0);
        context.lineTo(-0.6, -0.75);
        context.lineTo(-0.25, 0);
        context.lineTo(-0.6, 0.75);
        context.closePath();
        context.stroke();
        context.fill();
        context.restore();
    }

    function drawCross(context, { x, y }) {
        context.strokeStyle = '#ffffff';
        context.lineWidth = 0.25;
        context.beginPath();
        context.moveTo(x - 0.5, y - 0.5);
        context.lineTo(x + 0.5, y + 0.5);
        context.moveTo(x + 0.5, y - 0.5);
        context.lineTo(x - 0.5, y + 0.5);
        context.stroke();
    }

    function drawBoard(context) {
        context.fillStyle = 'rgba(255, 255, 255, 0.16)';
        for (let row = DOTS_EVERY; row < SIZE; row += DOTS_EVERY) {
            for (let col = DOTS_EVERY; col < SIZE; col += DOTS_EVERY) {
                context.fillRect(col - 0.08, row - 0.08, 0.16, 0.16);
            }
        }
    }

    function draw(context, { prev, next, share }) {
        drawBoard(context);
        const heads = next.players.map(({ cells }, seat) => (
            between(centerOf(prev.players[seat].cells[0]), centerOf(cells[0]), share)));
        // The trails of those who are out stay in the way, but look faded.
        next.players.forEach(({ cells, out }, seat) => {
            context.globalAlpha = out ? 0.5 : 1;
            drawTrail(context, trailOf(cells, heads[seat]), seat);
        });
        context.globalAlpha = 1;
        next.players.forEach((after, seat) => {
            if (after.out) {
                drawCross(context, heads[seat]);
            } else {
                drawRider(context, heads[seat], prev.players[seat], after, share, seat);
            }
        });
    }

    // ----- Starting -----

    Arena.createPage({
        name: 'light-trails',
        rules: Rules,
        body: 'trail',
        draw,
        chooseMove,
    });
})();
