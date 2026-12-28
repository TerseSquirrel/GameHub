// The rules of Light Trails, used by both the page and the online rooms.
// server/src/games.js says what each function is for.
//
// Squares are numbered row by row. Directions are 0 up, 1 right, 2 down, 3 left.
globalThis.LightTrailsRules = (() => {
    'use strict';

    const TICK_MS = 130;
    // Trails never go away, so the board fills up and a round has to end.
    const SIZE = 32;
    const COUNTDOWN = Math.round(3000 / TICK_MS);
    const MOST_TURNS = 2;
    // A rider about to crash waits instead, for up to this many steps, so that a turn
    // held up by a slow connection still saves it. Moving slowly earns them back.
    const MOST_GRACE = 2;
    const GRACE_PER_STEP = 0.25;

    // Where each rider starts and the way it faces, a quarter turn apart.
    const PLACES = [
        { row: 11, col: 4, dir: 1 },
        { row: 20, col: 27, dir: 3 },
        { row: 4, col: 20, dir: 2 },
        { row: 27, col: 11, dir: 0 },
    ];

    const opposite = (dir) => (dir + 2) % 4;

    // The square next to one, or -1 past the edge.
    function neighbor(cell, dir) {
        const row = Math.floor(cell / SIZE) + [-1, 0, 1, 0][dir];
        const col = (cell % SIZE) + [0, 1, 0, -1][dir];
        return row >= 0 && row < SIZE && col >= 0 && col < SIZE ? row * SIZE + col : -1;
    }

    // ----- Starting -----

    function start(starter, count) {
        return {
            // Every tick counts, and then every step once the countdown is over.
            ticks: 0,
            wait: COUNTDOWN,
            steps: 0,
            riders: Array.from({ length: count }, (_, seat) => {
                const { row, col, dir } = PLACES[(seat + starter) % count];
                const cell = row * SIZE + col;
                return {
                    // From the rider back to where it started.
                    cells: [cell, neighbor(cell, opposite(dir))],
                    dir,
                    // Turns waiting for the next steps.
                    turns: [],
                    grace: MOST_GRACE,
                    // Set to { why, at } once it has crashed. why is 'wall', 'self',
                    // 'left', or the seat whose trail it hit, and at is the step.
                    out: null,
                };
            }),
            winners: null,
            reason: '',
        };
    }

    // ----- Playing -----

    const isTurn = (dir, facing) => dir !== facing && dir !== opposite(facing);

    // A move is the direction to turn. It waits for the next step.
    function play(state, seat, dir) {
        const rider = state.riders[seat];
        if (state.winners || !rider || rider.out || !Number.isInteger(dir) || dir < 0 || dir > 3) {
            return null;
        }
        // Only the last choice before the start matters.
        const turns = state.wait ? [] : rider.turns;
        const isStraight = state.wait > 0 && dir === rider.dir;
        if (turns.length >= MOST_TURNS || !(isStraight || isTurn(dir, turns.at(-1) ?? rider.dir))) {
            return null;
        }
        const riders = [...state.riders];
        riders[seat] = { ...rider, turns: [...turns, dir] };
        return { ...state, riders };
    }

    // Decides together what every rider does next: { dir, next, action, why }.
    // action is 'move', 'wait' for a turn that may be on its way, or 'crash'.
    function plan(riders) {
        const plans = riders.map((rider) => {
            const dir = rider.turns[0] ?? rider.dir;
            return rider.out ? { action: 'none' }
                : { dir, next: neighbor(rider.cells[0], dir), action: 'move', why: null };
        });
        const owners = new Map(riders.flatMap(({ cells }, seat) => (
            cells.map((cell) => [cell, seat]))));
        // Why a rider can't move, or null if it can.
        const blockedBy = ({ next }, seat) => {
            const owner = next < 0 ? 'wall' : owners.get(next) ?? plans.findIndex((item, i) => (
                i !== seat && item.action === 'move' && item.next === next));
            return owner === -1 ? null : owner === seat ? 'self' : owner;
        };
        // One that waits leaves a shared square to the other, so look again until
        // nothing changes.
        for (;;) {
            const blocked = plans.flatMap((item, seat) => {
                const why = item.action === 'move' ? blockedBy(item, seat) : null;
                return why === null ? [] : [{ item, why, canWait: riders[seat].grace >= 1 }];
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
        const plans = plan(state.riders);
        const riders = state.riders.map((rider, seat) => {
            const { action, next, dir, why } = plans[seat];
            const turns = rider.turns.slice(1);
            if (action === 'none') {
                return rider;
            }
            if (action === 'crash') {
                return { ...rider, turns: [], out: { why, at: steps } };
            }
            return action === 'wait' ? { ...rider, turns, grace: rider.grace - 1 } : {
                ...rider,
                cells: [next, ...rider.cells],
                dir,
                turns,
                grace: Math.min(MOST_GRACE, rider.grace + GRACE_PER_STEP),
            };
        });
        return finish({
            ...state, ticks, steps, riders,
        });
    }

    // Ends the round once there is one rider left, or none.
    function finish(state) {
        const alive = state.riders.flatMap(({ out }, seat) => (out ? [] : [seat]));
        if (alive.length > 1) {
            return state;
        }
        // The last ones can crash at the same moment, and then they share it.
        const last = state.riders.flatMap(({ out }, seat) => (
            out?.at === state.steps && out.why !== 'left' ? [seat] : []));
        return alive.length ? { ...state, winners: alive }
            : { ...state, winners: last, reason: 'A tie.' };
    }

    function drop(state, seat) {
        if (state.winners || state.riders[seat].out) {
            return state;
        }
        const riders = [...state.riders];
        riders[seat] = { ...riders[seat], turns: [], out: { why: 'left', at: state.steps } };
        return finish({ ...state, riders });
    }

    const result = ({ winners, reason }) => (winners ? { winners, reason } : null);

    // ----- Views -----

    // A view is sent for every step, so it is as short as can be:
    //   n ticks, w wait, s steps
    //   p a list for each rider: [square, path], and then why, at once it is out
    // A path goes back from the rider as letters for the directions, each with how
    // many squares it goes for: 'd3a2' is three left and two up.
    function view({
        ticks, wait, steps, riders,
    }) {
        return {
            n: ticks,
            w: wait,
            s: steps,
            p: riders.map(({ cells, out }) => (
                [cells[0], pathOf(cells), ...(out ? [out.why, out.at] : [])])),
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

    // Turns a view back into { ticks, wait, steps, players }. Each player is
    // { cells, dir, out }, as in a state.
    function read({
        n, w, s, p,
    }) {
        return {
            ticks: n,
            wait: w,
            steps: s,
            players: p.map(([head, path, why, at]) => {
                const cells = [head];
                for (const [, letter, count] of path.matchAll(/([a-d])(\d+)/g)) {
                    for (let i = 0; i < count; i++) {
                        cells.push(neighbor(cells.at(-1), 'abcd'.indexOf(letter)));
                    }
                }
                return {
                    cells,
                    dir: opposite('abcd'.indexOf(path[0])),
                    out: at === undefined ? null : { why, at },
                };
            }),
        };
    }

    const canAct = (state, seat) => (
        state.riders ? !state.riders[seat].out : state.p[seat].length === 2);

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
        SIZE,
    };
})();
