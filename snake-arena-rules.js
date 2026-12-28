// The rules of Snake for two to four players, used by both the page and the online
// rooms. server/src/games.js says what each function is for.
//
// Squares are numbered row by row. Directions are 0 up, 1 right, 2 down, 3 left.
globalThis.SnakeArenaRules = (() => {
    'use strict';

    const TICK_MS = 140;
    const inTicks = (seconds) => Math.round((seconds * 1000) / TICK_MS);

    const SIZE = 24;
    const START_LENGTH = 4;
    // How much longer each bite makes a snake.
    const GROWTH = 2;
    const COUNTDOWN = inTicks(3);
    // The outside squares then close one ring at a time, so a round has to end.
    const CLOSE_START = inTicks(60);
    const CLOSE_EVERY = inTicks(5);
    const MOST_TURNS = 2;
    // A snake about to crash waits instead, for up to this many steps, so that a turn
    // held up by a slow connection still saves it. Moving slowly earns them back.
    const MOST_GRACE = 2;
    const GRACE_PER_STEP = 0.25;

    // Where each snake starts and the way it faces, a quarter turn apart.
    const PLACES = [
        { row: 6, col: 4, dir: 1 },
        { row: 17, col: 19, dir: 3 },
        { row: 4, col: 17, dir: 2 },
        { row: 19, col: 6, dir: 0 },
    ];

    const opposite = (dir) => (dir + 2) % 4;

    // The square next to one, or -1 past the edge.
    function neighbor(cell, dir) {
        const row = Math.floor(cell / SIZE) + [-1, 0, 1, 0][dir];
        const col = (cell % SIZE) + [0, 1, 0, -1][dir];
        return row >= 0 && row < SIZE && col >= 0 && col < SIZE ? row * SIZE + col : -1;
    }

    // How many rings have closed after this many steps.
    function closedRings(steps) {
        return steps < CLOSE_START ? 0
            : Math.min(SIZE / 2, 1 + Math.floor((steps - CLOSE_START) / CLOSE_EVERY));
    }

    // Which ring a square is in, from 0 at the edge.
    function ringOf(cell) {
        const row = Math.floor(cell / SIZE);
        const col = cell % SIZE;
        return Math.min(row, col, SIZE - 1 - row, SIZE - 1 - col);
    }

    // ----- Starting -----

    function newSnake({ row, col, dir }) {
        const cells = [row * SIZE + col];
        while (cells.length < START_LENGTH) {
            cells.push(neighbor(cells.at(-1), opposite(dir)));
        }
        return {
            // From head to tail.
            cells,
            dir,
            // Turns waiting for the next steps.
            turns: [],
            // How many squares it has still to grow.
            grow: 0,
            grace: MOST_GRACE,
            // Set to { why, at, length } once it has crashed. why is 'wall', 'self',
            // 'left', or the seat of the snake it ran into, and at is the step.
            out: null,
        };
    }

    function start(starter, count) {
        const snakes = Array.from({ length: count }, (_, seat) => (
            newSnake(PLACES[(seat + starter) % count])
        ));
        return {
            // Every tick counts, and then every step once the countdown is over.
            ticks: 0,
            wait: COUNTDOWN,
            steps: 0,
            snakes,
            foods: addFood([], snakes, 0, count + 1),
            winners: null,
            reason: '',
        };
    }

    // Fills up to a number of foods, in empty squares.
    function addFood(foods, snakes, closed, count) {
        const next = [...foods];
        if (next.length >= count) {
            return next;
        }
        const taken = new Set([...foods, ...snakes.flatMap(({ cells }) => cells)]);
        const free = [];
        for (let cell = 0; cell < SIZE * SIZE; cell++) {
            if (!taken.has(cell) && ringOf(cell) >= closed) {
                free.push(cell);
            }
        }
        while (next.length < count && free.length) {
            const i = crypto.getRandomValues(new Uint32Array(1))[0] % free.length;
            next.push(...free.splice(i, 1));
        }
        return next;
    }

    // ----- Playing -----

    const isTurn = (dir, facing) => dir !== facing && dir !== opposite(facing);

    // A move is the direction to turn. It waits for the next step.
    function play(state, seat, dir) {
        const snake = state.snakes[seat];
        if (state.winners || !snake || snake.out || !Number.isInteger(dir) || dir < 0 || dir > 3) {
            return null;
        }
        // Only the last choice before the start matters.
        const turns = state.wait ? [] : snake.turns;
        const isStraight = state.wait > 0 && dir === snake.dir;
        if (turns.length >= MOST_TURNS || !(isStraight || isTurn(dir, turns.at(-1) ?? snake.dir))) {
            return null;
        }
        const snakes = [...state.snakes];
        snakes[seat] = { ...snake, turns: [...turns, dir] };
        return { ...state, snakes };
    }

    // Decides together what every snake does next: { dir, next, action, why }.
    // action is 'move', 'wait' for a turn that may be on its way, or 'crash'.
    function plan(snakes, closed) {
        const plans = snakes.map((snake) => {
            const dir = snake.turns[0] ?? snake.dir;
            return snake.out ? { action: 'none' }
                : { dir, next: neighbor(snake.cells[0], dir), action: 'move', why: null };
        });
        const isMoving = ({ action }) => action === 'move';
        // Why a snake can't move, or null if it can.
        const blockedBy = ({ next }, seat) => {
            if (next < 0 || ringOf(next) < closed) {
                return 'wall';
            }
            const other = snakes.findIndex(({ cells, grow }, i) => {
                // The end of a tail moves out as heads move in.
                const isLeaving = plans[i].action === 'crash' || (isMoving(plans[i]) && !grow);
                const place = cells.indexOf(next);
                return (place >= 0 && !(isLeaving && place === cells.length - 1))
                    || (i !== seat && isMoving(plans[i]) && plans[i].next === next);
            });
            return other < 0 ? null : other === seat ? 'self' : other;
        };
        // One that waits is in the way of others, so look again until nothing changes.
        for (;;) {
            const blocked = plans.flatMap((item, seat) => {
                const why = isMoving(item) ? blockedBy(item, seat) : null;
                return why === null ? [] : [{ item, why, canWait: snakes[seat].grace >= 1 }];
            });
            if (!blocked.length) {
                return plans;
            }
            const isAnyWaiting = blocked.some(({ canWait }) => canWait);
            for (const { item, why, canWait } of blocked) {
                if (canWait) {
                    item.action = 'wait';
                } else if (!isAnyWaiting) {
                    Object.assign(item, { action: 'crash', why });
                }
            }
        }
    }

    function tick(state) {
        if (state.winners) {
            return state;
        }
        const ticks = state.ticks + 1;
        if (state.wait) {
            return { ...state, ticks, wait: state.wait - 1 };
        }
        const steps = state.steps + 1;
        const closed = closedRings(steps);
        const plans = plan(state.snakes, closed);
        const eaten = new Set();
        const snakes = state.snakes.map((snake, seat) => {
            const { action, next, dir, why } = plans[seat];
            if (action === 'none') {
                return snake;
            }
            const turns = snake.turns.slice(1);
            if (action === 'crash') {
                return takeOut(snake, why, steps);
            }
            const isMove = action === 'move';
            const cells = isMove
                ? [next, ...(snake.grow ? snake.cells : snake.cells.slice(0, -1))] : snake.cells;
            // The square it is on may have just closed.
            if (ringOf(cells[0]) < closed) {
                return takeOut(snake, 'wall', steps);
            }
            if (!isMove) {
                return { ...snake, turns, grace: snake.grace - 1 };
            }
            const isBite = state.foods.includes(next);
            if (isBite) {
                eaten.add(next);
            }
            return {
                ...snake,
                cells,
                dir,
                turns,
                grow: Math.max(0, snake.grow - 1) + (isBite ? GROWTH : 0),
                grace: Math.min(MOST_GRACE, snake.grace + GRACE_PER_STEP),
            };
        });
        const foods = state.foods.filter((cell) => !eaten.has(cell) && ringOf(cell) >= closed);
        return finish({
            ...state,
            ticks,
            steps,
            snakes,
            foods: addFood(foods, snakes, closed, snakes.length + 1),
        });
    }

    function takeOut(snake, why, at) {
        return {
            ...snake, cells: [], turns: [], out: { why, at, length: snake.cells.length },
        };
    }

    // Ends the round once there is one snake left, or none.
    function finish(state) {
        const { snakes, steps } = state;
        const alive = snakes.flatMap(({ out }, seat) => (out ? [] : [seat]));
        if (alive.length > 1) {
            return state;
        }
        if (alive.length) {
            return { ...state, winners: alive };
        }
        // The last ones crashed at the same moment, so size decides.
        const last = snakes.flatMap(({ out }, seat) => (
            out.at === steps && out.why !== 'left' ? [seat] : []));
        const longest = Math.max(...last.map((seat) => snakes[seat].out.length));
        const winners = last.filter((seat) => snakes[seat].out.length === longest);
        return {
            ...state,
            winners,
            reason: winners.length < last.length ? 'Longest in the last crash.' : 'A tie.',
        };
    }

    function drop(state, seat) {
        if (state.winners || state.snakes[seat].out) {
            return state;
        }
        const snakes = [...state.snakes];
        snakes[seat] = takeOut(snakes[seat], 'left', state.steps);
        return finish({ ...state, snakes });
    }

    const result = ({ winners, reason }) => (winners ? { winners, reason } : null);

    // ----- Views -----

    // A view is sent for every step, so it is as short as can be:
    //   n ticks, w wait, s steps, f foods
    //   p a list for each snake: [head, path], or [length, why, at] once it is out
    // A path goes from the head to the tail as letters for the directions, each with
    // how many squares it goes for: 'd3a2' is three left and two up.
    function view({
        ticks, wait, steps, foods, snakes,
    }) {
        return {
            n: ticks,
            w: wait,
            s: steps,
            f: foods,
            p: snakes.map(({ cells, out }) => (
                out ? [out.length, out.why, out.at] : [cells[0], pathOf(cells)])),
        };
    }

    function pathOf(cells) {
        let path = '';
        let last = -1;
        let count = 0;
        const add = () => {
            path += last < 0 ? '' : 'abcd'[last] + count;
        };
        for (let i = 1; i < cells.length; i++) {
            const step = cells[i] - cells[i - 1];
            const dir = step === -SIZE ? 0 : step === 1 ? 1 : step === SIZE ? 2 : 3;
            if (dir !== last) {
                add();
                last = dir;
                count = 0;
            }
            count++;
        }
        add();
        return path;
    }

    // Turns a view back into { ticks, wait, steps, foods, players }. Each player is
    // { cells, dir, out }, as in a state.
    function read({
        n, w, s, f, p,
    }) {
        return {
            ticks: n,
            wait: w,
            steps: s,
            foods: f,
            players: p.map(([first, second, at]) => {
                if (at !== undefined) {
                    return { cells: [], dir: 0, out: { why: second, at, length: first } };
                }
                const cells = [first];
                for (const [, letter, count] of second.matchAll(/([a-d])(\d+)/g)) {
                    for (let i = 0; i < count; i++) {
                        cells.push(neighbor(cells.at(-1), 'abcd'.indexOf(letter)));
                    }
                }
                return { cells, dir: opposite('abcd'.indexOf(second[0])), out: null };
            }),
        };
    }

    const canAct = (state, seat) => (
        state.snakes ? !state.snakes[seat].out : state.p[seat].length === 2);

    return {
        seats: { min: 2, max: 4 },
        tickMs: TICK_MS,
        start,
        play,
        tick,
        drop,
        result,
        view,
        read,
        canAct,
        neighbor,
        ringOf,
        closedRings,
        SIZE,
    };
})();
