(() => {
    'use strict';

    const Rules = globalThis.BackgammonRules;
    const { BAR, OFF, CHECKERS } = Rules;
    const SIDES = ['White', 'Black'];
    const STEP_MS = 380;

    // The board is 14 columns wide and 12 rows high, measured in checkers.
    const BAR_COLUMN = 6;
    const TRAY_COLUMN = 13;
    const ROWS = 12;
    const POINT_ROWS = 5;

    const pipsEl = document.getElementById('pips');
    const spotsEl = document.getElementById('spots');
    const checkersEl = document.getElementById('checkers');
    const diceEl = document.getElementById('dice');
    const undoEl = document.getElementById('undo');
    const doneEl = document.getElementById('done');
    const hintEl = document.getElementById('hint');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    // ----- Computer player -----

    const POINTS = Array.from({ length: 24 }, (_, i) => i + 1);
    const ROLLS = POINTS.slice(0, 6).flatMap((a) => POINTS.slice(0, a).map((b) => [a, b]));

    // How often the easy computer moves without thinking.
    const EASY_MISTAKES = 0.4;
    // How many turns the hard computer looks further into, and for how long.
    const CANDIDATES = 8;
    const LONGEST_THINK_MS = 700;

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    const pipsLeft = (side) => side.reduce((sum, count, place) => sum + count * place, 0);

    // Every different way to play a turn, as { sides, move }.
    function allTurns(sides, seat, roll) {
        const { diceToPlay, without, options } = Rules;
        const orders = roll[0] === roll[1] ? [diceToPlay(roll)] : [roll, [roll[1], roll[0]]];
        let best = [{ sides, move: [] }];
        for (const order of orders) {
            let turns = [{ sides, move: [] }];
            for (const die of order) {
                const next = new Map();
                for (const turn of turns) {
                    for (let from = 1; from <= Rules.BAR; from++) {
                        const after = Rules.step(turn.sides, seat, from, die);
                        if (after && !next.has(String(after))) {
                            next.set(String(after), { sides: after, move: [...turn.move, [from, die]] });
                        }
                    }
                }
                if (!next.size) {
                    break;
                }
                turns = [...next.values()];
            }
            const length = turns[0].move.length;
            if (length > best[0].move.length) {
                best = turns;
            } else if (length === best[0].move.length && length) {
                best = [...best, ...turns];
            }
        }
        // When only one die can be played, the rules say which.
        if (best[0].move.length === 1 && roll[0] !== roll[1]) {
            const { die } = options(sides, seat, roll)[0];
            best = best.filter(({ move }) => move[0][1] === die);
        }
        return best;
    }

    // The chance that the other player hits something on their next roll, times
    // how many pips it would cost.
    function danger(mine, theirs) {
        let cost = 0;
        for (const [a, b] of ROLLS) {
            let worst = 0;
            for (let place = 1; place <= 24; place++) {
                if (mine[place] === 1 && canHit(mine, theirs, 25 - place, a, b)) {
                    worst = Math.max(worst, 25 - place);
                }
            }
            cost += worst * (a === b ? 1 : 2);
        }
        return cost / 36;
    }

    // to is counted from the side of the player who is hitting.
    function canHit(mine, theirs, to, a, b) {
        const isOpen = (place) => mine[25 - place] < 2;
        const isWaiting = (from) => !theirs[Rules.BAR] || from === Rules.BAR;
        const has = (from) => from <= Rules.BAR && theirs[from] > 0 && isWaiting(from);
        if (a === b) {
            for (let steps = 1; steps <= 4; steps++) {
                if (steps > 1 && !isOpen(to + a * (steps - 1))) {
                    return false;
                }
                if (to + a * steps > Rules.BAR) {
                    return false;
                }
                if (has(to + a * steps)) {
                    return true;
                }
            }
            return false;
        }
        return has(to + a) || has(to + b)
            || (has(to + a + b) && (isOpen(to + a) || isOpen(to + b)));
    }

    function traits(side) {
        let home = 0;
        let run = 0;
        let prime = 0;
        let blots = 0;
        let spare = 0;
        let back = 0;
        let anchor = 0;
        for (let place = 1; place <= 24; place++) {
            const count = side[place];
            run = count > 1 ? run + 1 : 0;
            prime = Math.max(prime, run);
            blots += count === 1 ? 1 : 0;
            spare += Math.max(0, count - 3);
            if (count > 1 && place <= 6) {
                home++;
            }
            if (place > 18) {
                back += count;
                anchor = count > 1 ? 1 : anchor;
            }
        }
        const key = (side[5] > 1 ? 1 : 0) + (side[4] > 1 ? 1 : 0) + (side[7] > 1 ? 1 : 0);
        return {
            pips: pipsLeft(side), home, prime: Math.max(0, prime - 2) ** 2, blots, spare, back,
            anchor, key, bar: side[Rules.BAR], off: side[Rules.OFF],
        };
    }

    // What matters in a position, for the player who has just moved.
    function measure(mine, theirs) {
        const me = traits(mine);
        const them = traits(theirs);
        const isRace = mine.findLastIndex(Boolean) + theirs.findLastIndex(Boolean) < 25;
        if (isRace) {
            const low = (side) => side[1] + side[2] * 0.5;
            return [1, (them.pips - me.pips) / (10 + Math.min(me.pips, them.pips)) ,
                (me.off - them.off) / 15, (low(theirs) - low(mine)) / 10, me.pips < 1 ? 1 : 0,
                them.off ? 0 : 1 / (1 + me.pips / 10)];
        }
        const risk = danger(mine, theirs) / 10;
        const chance = danger(theirs, mine) / 10;
        return [1, (them.pips - me.pips) / 100, them.bar - me.bar, me.home - them.home,
            (me.home * them.bar - them.home * me.bar) / 5, (me.prime - them.prime) / 4,
            me.anchor - them.anchor, them.back - me.back, them.spare - me.spare, risk, chance,
            them.blots - me.blots, (me.off - them.off) / 5, me.key - them.key,
            (me.prime * them.back - them.prime * me.back) / 8, (risk * them.home) / 5,
            (chance * me.home) / 5];
    }

    // How much each of those is worth in points, learned by having the computer
    // play itself.
    const WEIGHTS = {
        contact: [-0.059, 1.187, -0.029, 0, 0.572, 0.043, -0.047, 0.097, 0.02, -0.056, -0.09,
            0.031, 0.763, 0.065, 0.098, -0.461, 0.157],
        race: [-0.196, 0.115, 3.222, -1.08, -0.085, 0.278],
    };

    // Roughly how many points the player who has just moved can expect.
    function rate(sides, seat) {
        const result = Rules.result({ sides });
        if (result) {
            return result.points;
        }
        const values = measure(sides[seat], sides[1 - seat]);
        const weights = values.length === WEIGHTS.race.length ? WEIGHTS.race : WEIGHTS.contact;
        return values.reduce((sum, value, i) => sum + value * weights[i], 0);
    }

    // Looks at the other player's best answer to every roll.
    function rateDeeper(sides, seat) {
        if (Rules.result({ sides })) {
            return rate(sides, seat);
        }
        const total = ROLLS.reduce((sum, roll) => {
            const answers = allTurns(sides, 1 - seat, roll)
                .map((turn) => rate(turn.sides, 1 - seat));
            return sum + Math.max(...answers) * (roll[0] === roll[1] ? 1 : 2);
        }, 0);
        return -total / 36;
    }

    const rest = () => new Promise((resolve) => {
        setTimeout(resolve);
    });

    async function chooseMove({ sides, dice }, seat, level) {
        const turns = allTurns(sides, seat, dice);
        if (level === 'easy' && Math.random() < EASY_MISTAKES) {
            return pickOne(turns).move;
        }
        for (const turn of turns) {
            turn.score = rate(turn.sides, seat);
        }
        turns.sort((a, b) => b.score - a.score);
        if (level === 'easy' || turns.length === 1) {
            return turns[0].move;
        }
        const started = performance.now();
        let best = turns[0];
        let bestScore = -Infinity;
        for (const turn of turns.slice(0, CANDIDATES)) {
            const score = rateDeeper(turn.sides, seat);
            if (score > bestScore) {
                best = turn;
                bestScore = score;
            }
            if (performance.now() - started > LONGEST_THINK_MS) {
                break;
            }
            // Lets the page keep up between turns.
            await rest();
        }
        return best.move;
    }

    // ----- Turn in progress -----

    // Only the room or the shared code changes the real state. The steps taken
    // so far are kept here until the player is done, with a list for each tap.
    let info = null;
    let shownView = '';
    let pending = [];
    let picked = null;
    // The other player's turn being shown step by step, or null.
    let replay = null;
    let replayTimer = 0;

    function current() {
        let { sides } = info.view;
        let dice = Rules.diceToPlay(info.view.dice);
        for (const [from, die] of pending.flat()) {
            sides = Rules.step(sides, info.me, from, die);
            dice = Rules.without(dice, die);
        }
        const steps = info.canPlay && !replay ? Rules.options(sides, info.me, dice) : [];
        return { sides, dice, steps };
    }

    // Everywhere one checker can go, as place => list of [place, die]. It can go
    // several steps at once, unless the way there makes a difference.
    function routes({ sides, dice }, from) {
        const found = new Map();
        const visit = (board, left, place, path) => {
            for (const next of Rules.options(board, info.me, left)) {
                if (next.from === place) {
                    const to = Math.max(OFF, place - next.die);
                    const route = { path: [...path, [place, next.die]], end: String(next.sides) };
                    found.set(to, [...(found.get(to) || []), route]);
                    if (to !== OFF) {
                        visit(next.sides, Rules.without(left, next.die), to, route.path);
                    }
                }
            }
        };
        visit(sides, dice, from, []);
        return new Map([...found].flatMap(([to, list]) => {
            // The smaller die is enough when both could take a checker off.
            list.sort((a, b) => a.path.length - b.path.length || a.path[0][1] - b.path[0][1]);
            const isClear = list[0].path.length === 1
                || list.every(({ end }) => end === list[0].end);
            return isClear ? [[to, list[0].path]] : [];
        }));
    }

    // A checker on the bar has to go first, so it is already picked.
    function pickedPlace({ sides, steps }) {
        return picked ?? (steps.length && sides[info.me][BAR] ? BAR : null);
    }

    function press(spot) {
        const now = current();
        if (!now.steps.length) {
            return;
        }
        const place = placeOf(spot, info.me);
        const from = pickedPlace(now);
        const path = from === null ? null : routes(now, from).get(place);
        if (path) {
            pending.push(path);
            picked = null;
        } else {
            const canMove = now.steps.some((step) => step.from === place);
            picked = canMove && place !== picked ? place : null;
        }
        versus.redraw();
    }

    // ----- Showing the other player's turn -----

    function startReplay(sides, { seat, dice, move }) {
        replay = { sides, seat, left: Rules.diceToPlay(dice), dice, steps: [...move] };
        replayTimer = setTimeout(nextReplayStep, STEP_MS);
    }

    function nextReplayStep() {
        const next = replay.steps.shift();
        if (next) {
            replay.sides = Rules.step(replay.sides, replay.seat, ...next);
            replay.left = Rules.without(replay.left, next[1]);
            replayTimer = setTimeout(nextReplayStep, STEP_MS);
        } else {
            replay = null;
        }
        versus.redraw();
    }

    // Starts afresh when the real state changes.
    function follow(next) {
        const text = next.isWaiting ? '' : JSON.stringify([next.mode, next.viewer, next.view]);
        if (text === shownView) {
            info = next;
            return;
        }
        const before = info && shownView && { ...info, sides: current().sides };
        clearTimeout(replayTimer);
        replay = null;
        info = next;
        shownView = text;
        pending = [];
        picked = null;
        const { last, turns, sides } = next.view;
        if (before && last && before.mode === next.mode && before.view.turns === turns - 1
            && String(before.sides) !== String(sides) && !reducedMotion.matches) {
            startReplay(before.view.sides, last);
        }
    }

    // ----- Places on the board -----

    // Each spot is a button. place is counted by the player the board is drawn
    // for, whose home is at the bottom right.
    function createSpot(kind, place, column, isTop) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `spot ${kind}${isTop ? ' top' : ''}${column % 2 ? ' odd' : ''}`;
        button.style.setProperty('--column', column);
        button.innerHTML = '<span class="count"></span><span class="ring"></span>';
        const spot = { kind, place, column, isTop, button };
        button.addEventListener('click', () => press(spot));
        spotsEl.append(button);
        return spot;
    }

    function columnOf(place) {
        const column = place > 12 ? place - 13 : 12 - place;
        return column < BAR_COLUMN ? column : column + 1;
    }

    // In reading order, for the keyboard.
    const spots = [
        ...[13, 14, 15, 16, 17, 18].map((place) => createSpot('point', place, columnOf(place), true)),
        createSpot('bar', BAR, BAR_COLUMN, null),
        ...[19, 20, 21, 22, 23, 24].map((place) => createSpot('point', place, columnOf(place), true)),
        createSpot('tray', OFF, TRAY_COLUMN, true),
        ...[12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
            .map((place) => createSpot('point', place, columnOf(place), false)),
        createSpot('tray', OFF, TRAY_COLUMN, false),
    ];

    // What a seat calls a spot, or null if it is no use to them.
    function placeOf({ kind, place, isTop }, seat) {
        const isMine = seat === info.viewer;
        if (kind === 'tray') {
            return isTop === isMine ? null : OFF;
        }
        return kind === 'bar' || isMine ? place : BAR - place;
    }

    // ----- Drawing -----

    const checkers = SIDES.map((name) => Array.from({ length: CHECKERS }, () => {
        const el = document.createElement('span');
        el.className = `checker ${name.toLowerCase()}`;
        checkersEl.append(el);
        return { el, place: null };
    }));

    // Where the checker at this height in its stack goes, in rows and columns.
    function positionOf(seat, place, height, count) {
        const isMine = seat === info.viewer;
        const squeeze = (rows) => height * Math.min(1, (rows - 1) / Math.max(1, count - 1));
        if (place === BAR) {
            const y = ROWS / 2 + squeeze(POINT_ROWS + 1);
            return [BAR_COLUMN, isMine ? y : ROWS - 1 - y];
        }
        const spot = isMine ? place : BAR - place;
        const isTop = place === OFF ? !isMine : spot > 12;
        const y = place === OFF ? height / 3 : squeeze(POINT_ROWS);
        const size = place === OFF ? 1 / 3 : 1;
        return [place === OFF ? TRAY_COLUMN : columnOf(spot), isTop ? y : ROWS - size - y];
    }

    // Moves as few checkers as possible, so each one slides to its new place.
    function drawCheckers(sides, marks) {
        sides.forEach((side, seat) => {
            const stacks = side.map(() => []);
            const spare = [];
            for (const checker of checkers[seat]) {
                const stack = stacks[checker.place];
                if (stack && stack.length < side[checker.place]) {
                    stack.push(checker);
                } else {
                    spare.push(checker);
                }
            }
            stacks.forEach((stack, place) => {
                while (stack.length < side[place]) {
                    stack.push(spare.pop());
                }
                stack.forEach((checker, height) => {
                    const isLast = height === stack.length - 1;
                    const [x, y] = positionOf(seat, place, height, stack.length);
                    checker.place = place;
                    checker.el.style.setProperty('--x', x);
                    checker.el.style.setProperty('--y', y);
                    checker.el.style.zIndex = height + 1;
                    checker.el.textContent = place !== OFF && isLast && stack.length > POINT_ROWS
                        ? stack.length : '';
                    checker.el.classList.toggle('off', place === OFF);
                    checker.el.classList.toggle('movable', isLast && marks.movable(seat, place));
                    checker.el.classList.toggle('picked', isLast && marks.isPicked(seat, place));
                    checker.el.classList.toggle('moved',
                        place !== OFF && height >= stack.length - marks.moved(seat, place));
                });
            });
            // The newest checker belongs on top, so remember this order.
            checkers[seat] = stacks.flat();
        });
    }

    const DOTS = {
        1: [[5, 5]],
        2: [[2.5, 2.5], [7.5, 7.5]],
        3: [[2.5, 2.5], [5, 5], [7.5, 7.5]],
        4: [[2.5, 2.5], [7.5, 2.5], [2.5, 7.5], [7.5, 7.5]],
        5: [[2.5, 2.5], [7.5, 2.5], [5, 5], [2.5, 7.5], [7.5, 7.5]],
        6: [[2.5, 2.3], [7.5, 2.3], [2.5, 5], [7.5, 5], [2.5, 7.7], [7.5, 7.7]],
    };

    // left is the dice still to be played. The others are faded.
    function drawDice(seat, dice, left) {
        const unused = [...left];
        diceEl.innerHTML = dice.map((die) => {
            const i = unused.indexOf(die);
            if (i >= 0) {
                unused.splice(i, 1);
            }
            const dots = DOTS[die].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1"/>`).join('');
            return `<svg class="die ${SIDES[seat].toLowerCase()}${i < 0 ? ' used' : ''}" viewBox="0 0 10 10">${dots}</svg>`;
        }).join('');
        diceEl.setAttribute('aria-label',
            dice.length ? `${SIDES[seat]} rolled ${dice[0]} and ${dice[1]}` : '');
    }

    // How many of a side's checkers in each place arrived during a turn, and
    // where they came from.
    function changes(last) {
        const arrived = Array(BAR + 1).fill(0);
        for (const [from, die] of last?.move || []) {
            arrived[from]--;
            arrived[Math.max(OFF, from - die)]++;
        }
        return arrived;
    }

    function draw(next) {
        follow(next);
        const { view, viewer, me, mode, isWaiting, canPlay } = info;
        const now = current();
        const sides = replay ? replay.sides : now.sides;
        const from = pickedPlace(now);
        const targets = from === null ? new Map() : routes(now, from);
        const last = replay || pending.length ? null : view.last;
        const arrived = changes(last);

        drawCheckers(sides, {
            movable: (seat, place) => seat === me && now.steps.some((step) => step.from === place),
            isPicked: (seat, place) => seat === me && place === from,
            moved: (seat, place) => (seat === last?.seat ? Math.max(0, arrived[place]) : 0),
        });
        for (const spot of spots) {
            const isTarget = targets.has(placeOf(spot, me));
            const isLeft = Boolean(last) && arrived[placeOf(spot, last.seat)] < 0;
            spot.button.classList.toggle('target', isTarget);
            spot.button.classList.toggle('left', isLeft);
            spot.button.classList.toggle('open', isTarget
                || now.steps.some((step) => step.from === placeOf(spot, me)));
            spot.button.setAttribute('aria-label',
                `${describeSpot(spot, sides)}${isTarget ? ', can move here' : ''}`);
            if (spot.kind === 'tray') {
                spot.button.firstChild.textContent = sides[spot.isTop ? 1 - viewer : viewer][OFF] || '';
            }
        }

        if (isWaiting) {
            drawDice(me, [], []);
        } else if (replay || Rules.result(view)) {
            const shown = replay || { ...view.last, left: [] };
            drawDice(shown.seat, Rules.diceToPlay(shown.dice), shown.left);
        } else {
            drawDice(view.turn, Rules.diceToPlay(view.dice), now.dice);
        }
        const pips = [viewer, 1 - viewer].map((seat) => pipsLeft(sides[seat]));
        pipsEl.textContent = pips.join(' - ');
        hintEl.textContent = `Tap a ringed checker, then a spot. Get home (${mode === 'local'
            ? 'White bottom right, Black top right' : 'bottom right'}), then off.`;
        undoEl.hidden = !canPlay;
        doneEl.hidden = !canPlay;
        undoEl.disabled = !pending.length;
        doneEl.disabled = Boolean(replay) || now.steps.length > 0;
    }

    function describeSpot(spot, sides) {
        const name = { point: `Point ${spot.place}`, bar: 'Bar', tray: 'Off the board' }[spot.kind];
        const counts = SIDES.flatMap((side, seat) => {
            const count = sides[seat][placeOf(spot, seat)];
            return count ? [`${count} ${side}`] : [];
        });
        return `${name}, ${counts.join(' and ') || 'empty'}`;
    }

    // ----- Text -----

    function note({ view, result, canPlay, me, names }) {
        if (result || replay) {
            return '';
        }
        if (canPlay) {
            const now = current();
            if (!now.steps.length) {
                return pending.length ? '- tap Done to finish' : '- no move, so tap Done';
            }
            if (now.sides[me][BAR]) {
                return '- leave the bar first';
            }
        }
        if (view.last && !view.last.move.length && !pending.length) {
            return `- ${names[view.last.seat]} could not move`;
        }
        return view.turns ? '' : '- rolled higher';
    }

    // ----- Input -----

    undoEl.addEventListener('click', () => {
        pending.pop();
        picked = null;
        versus.redraw();
    });

    doneEl.addEventListener('click', () => versus.play(pending.flat()));

    spotsEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
        }[event.key];
        const here = spots.find(({ button }) => button === document.activeElement);
        if (!step || !here) {
            return;
        }
        event.preventDefault();
        const isTop = step[1] ? step[1] < 0 : here.isTop ?? true;
        spots.find((spot) => spot.column === here.column + step[0]
            && (spot.isTop === isTop || spot.isTop === null))?.button.focus();
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;
    const isDice = (dice) => dice.length === 2
        && dice.every((die) => Number.isInteger(die) && die >= 1 && die <= 6);

    function isValidSide(side) {
        return side.length === BAR + 1
            && side.every((count) => Number.isInteger(count) && count >= 0)
            && side.reduce((sum, count) => sum + count, 0) === CHECKERS;
    }

    function isValidState({ sides, turn, dice, turns, last }) {
        return sides.length === 2 && sides.every(isValidSide)
            && sides[0].every((count, place) => place === OFF || place === BAR || !count
                || !sides[1][BAR - place])
            && isSeat(turn) && isDice(dice) && Number.isInteger(turns)
            && (last === null ? !Rules.result({ sides })
                : isSeat(last.seat) && isDice(last.dice)
                && last.move.every(([from, die]) => from > OFF && from <= BAR && isDice([die, die])));
    }

    const versus = Versus.createGame({
        name: 'backgammon',
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName: (view, seat) => SIDES[seat],
        note,
        // The computer may have gone first, which is no reason to ask.
        isLong: ({ view, viewer, mode }) => pending.length > 0
            || view.turns > (mode !== 'online' && view.last?.seat !== viewer ? 1 : 0),
    });
})();
