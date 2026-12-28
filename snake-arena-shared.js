// Shared by Snake with several players and Light Trails, where everyone moves at
// once: steering, smooth movement between steps, countdowns and pausing.
// party.js does the rest.
//
// The page needs what party.js needs, #players, #hint, and a .stage holding
// #canvas, #count and a #cover button with #cover-title.
const Arena = (() => {
    'use strict';

    // Each has its own brightness and pattern as well as its own hue. mark is the
    // color of the pattern.
    const COLORS = [
        { name: 'yellow', body: '#ffe9a0', edge: '#8a6d1c', mark: '#b08a24' },
        { name: 'blue', body: '#5bb8f5', edge: '#1c5b86', mark: '#0f4a78' },
        { name: 'orange', body: '#ef7d2e', edge: '#6e3208', mark: '#ffe2c4' },
        { name: 'pink', body: '#c93b80', edge: '#6b1540', mark: '#ffc4de' },
    ];

    const ARROWS = {
        ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3,
    };
    const LETTERS = {
        KeyW: 0, KeyD: 1, KeyS: 2, KeyA: 3,
    };
    // How far a finger moves to turn, in pixels.
    const SWIPE_DISTANCE = 16;
    // Turns sent in a short time, well inside what the room allows.
    const MOST_TURNS = 50;
    const TURNS_MS = 10 * 1000;
    // Two people can share a screen or a keyboard, but not more.
    const MOST_SHARING = 2;

    const RESUME_MS = 1500;
    // How long the marker for a turn waits for it to happen.
    const TURN_SHOWN_MS = 500;
    const CRASH_MS = 700;
    const END_DELAY_MS = 1100;
    // Steps that arrive in a bunch are played faster, or skipped if there are too
    // many. One waiting is usual, so that only hurries slightly.
    const CATCH_UP = [0, 0.05, 0.35, 0.7, 1];
    const MOST_BEHIND = 4;
    // A longer gap than this isn't animated.
    const LONGEST_FRAME_MS = 100;

    const byId = (id) => document.getElementById(id);
    const between = (a, b, share) => ({
        x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share,
    });

    // game has:
    //   name, rules, chooseMove, isLong
    //                  as for party.js. rules.read(view) gives { ticks, wait, steps,
    //                  players: [{ cells, dir, out }] }, with the head first.
    //   body           what people run into, 'tail' or 'trail'
    //   draw(context, frame)
    //                  draws the board with a square one unit wide. frame has prev
    //                  and next, which are what read gives for two steps, share of
    //                  the way between them, now, and crashes: [{ seat, cells, age }]
    //                  with age from 0 to 1.
    function createPage(game) {
        const { rules } = game;
        const { SIZE, tickMs } = rules;
        const canvasEl = byId('canvas');
        const countEl = byId('count');
        const coverEl = byId('cover');
        const modeEl = byId('mode');
        const playersEl = byId('players');
        const newGameEl = byId('new-game');

        let info = null;
        // What the latest view says.
        let latest = null;
        // On this device a round waits until someone is ready, and can be paused.
        let isHeld = true;
        let mustCount = false;

        const centerOf = (cell) => ({
            x: (cell % SIZE) + 0.5, y: Math.floor(cell / SIZE) + 0.5,
        });
        const isLocal = () => info?.mode === 'local';
        const isPlaying = () => Boolean(info) && !info.isWaiting && !info.result;

        // ----- Waiting and pausing -----

        const heldRules = {
            ...rules,
            tick(state) {
                if (isHeld) {
                    return state;
                }
                if (mustCount) {
                    mustCount = false;
                    const wait = Math.max(state.wait, Math.round(RESUME_MS / tickMs));
                    return { ...state, ticks: state.ticks + 1, wait };
                }
                return rules.tick(state);
            },
        };

        function hold() {
            if (isPlaying() && info.mode !== 'online' && !isHeld) {
                isHeld = true;
                party.redraw();
            }
        }

        function release() {
            if (isHeld) {
                isHeld = false;
                mustCount = latest.steps > 0;
                // Otherwise Space or Enter would press the button again.
                document.activeElement.blur();
                party.redraw();
            }
        }

        // ----- Playing back the steps -----

        let prev = null;
        let next = null;
        let queue = [];
        let share = 1;
        let crashes = [];
        let isStale = true;
        let lastFrame = 0;

        const outsOf = ({ players }) => players.filter(({ out }) => out).length;

        function show(view) {
            latest = rules.read(view);
            const last = queue.at(-1) ?? next;
            isStale = true;
            if (!last || latest.ticks < last.ticks || latest.players.length !== last.players.length) {
                prev = latest;
                next = latest;
                queue = [];
                crashes = [];
                share = 1;
            } else if (latest.ticks > last.ticks || outsOf(latest) !== outsOf(last)) {
                queue.push(latest);
                queue = queue.length > MOST_BEHIND ? queue.slice(-1) : queue;
            }
        }

        function advance(now) {
            const elapsed = Math.min(LONGEST_FRAME_MS, Math.max(0, now - lastFrame));
            lastFrame = now;
            share += (elapsed / tickMs) * (1 + CATCH_UP[queue.length]);
            while (share >= 1 && queue.length) {
                prev = next;
                next = queue.shift();
                share -= 1;
                next.players.forEach(({ out }, seat) => {
                    if (out && !prev.players[seat].out) {
                        crashes.push({ seat, cells: prev.players[seat].cells, start: now });
                    }
                });
            }
            share = Math.min(share, 1);
            crashes = crashes.filter(({ start }) => now - start < CRASH_MS);
        }

        function frame(now) {
            requestAnimationFrame(frame);
            const isMoving = share < 1 || queue.length || crashes.length || turn;
            advance(now);
            if (next && (isStale || isMoving)) {
                isStale = false;
                paint(now);
            }
        }

        // ----- Drawing -----

        function paint(now) {
            const { context, width } = Arcade.prepare(canvasEl);
            context.scale(width / SIZE, width / SIZE);
            context.lineCap = 'round';
            context.lineJoin = 'round';
            game.draw(context, {
                prev,
                next,
                share,
                now,
                crashes: crashes.map((crash) => ({ ...crash, age: (now - crash.start) / CRASH_MS })),
            });
            crashes.forEach((crash) => drawCrash(context, crash, now));
            if (!info.isWaiting) {
                next.players.forEach((player, seat) => {
                    if (!player.out) {
                        drawPlayerMarks(context, seat, now, SIZE / width);
                    }
                });
            }
        }

        const headOf = (seat) => between(
            centerOf(prev.players[seat].cells[0] ?? next.players[seat].cells[0]),
            centerOf(next.players[seat].cells[0]),
            share,
        );

        function drawCrash(context, { seat, cells, start }, now) {
            const { x, y } = centerOf(cells[0]);
            const age = (now - start) / CRASH_MS;
            context.strokeStyle = COLORS[seat].body;
            context.globalAlpha = 1 - age;
            context.lineWidth = 0.35;
            for (let i = 0; i < 8; i++) {
                const angle = (i * Math.PI) / 4;
                const from = 0.5 + age * 1.6;
                context.beginPath();
                context.moveTo(x + Math.cos(angle) * from, y + Math.sin(angle) * from);
                context.lineTo(x + Math.cos(angle) * (from + 0.5), y + Math.sin(angle) * (from + 0.5));
                context.stroke();
            }
            context.globalAlpha = 1;
        }

        // Names everyone before the start, and always rings this player's own head.
        function drawPlayerMarks(context, seat, now, pixel) {
            const { x, y } = headOf(seat);
            const isMe = !isLocal() && seat === info.viewer;
            if (isMe) {
                context.strokeStyle = '#ffffff';
                context.lineWidth = Math.max(0.12, 1.5 * pixel);
                context.beginPath();
                context.arc(x, y, 0.95, 0, Math.PI * 2);
                context.stroke();
            }
            if (turn?.seat === seat) {
                drawTurn(context, x, y, now);
            }
            if (!next.wait) {
                return;
            }
            const text = info.names[seat];
            context.font = `600 ${13 * pixel}px 'Segoe UI', Tahoma, sans-serif`;
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            const half = context.measureText(text).width / 2 + 6 * pixel;
            const left = Math.min(Math.max(x, half), SIZE - half);
            // In front of a head that is going down, so not over its own body.
            const isBelow = next.players[seat].dir === 2;
            const top = y + (1.2 + 11 * pixel) * (isBelow ? 1 : -1);
            context.fillStyle = isMe ? '#ffffff' : 'rgba(23, 33, 43, 0.85)';
            context.fillRect(left - half, top - 9 * pixel, half * 2, 18 * pixel);
            context.fillStyle = isMe ? '#17212b' : '#ffffff';
            context.fillText(text, left, top);
        }

        // Shows a turn as soon as it is asked for, even if the room is far away.
        function drawTurn(context, x, y, now) {
            const isDone = next.players[turn.seat].dir === turn.dir;
            if (isDone || now > turn.until) {
                turn = null;
                return;
            }
            context.save();
            context.translate(x, y);
            context.rotate((turn.dir - 1) * (Math.PI / 2));
            context.fillStyle = '#ffffff';
            context.beginPath();
            context.moveTo(2.1, 0);
            context.lineTo(1.3, -0.65);
            context.lineTo(1.3, 0.65);
            context.fill();
            context.restore();
        }

        // ----- The page around the board -----

        let endTimer = 0;
        let isEndShown = false;

        function draw(nextInfo) {
            info = nextInfo;
            show(info.view);
            const isOut = isPlaying() && !isLocal() && Boolean(latest.players[info.me].out);
            // Nothing left to do but watch, or start again.
            const isEnd = Boolean(info.result) || (isOut && info.mode !== 'online');
            if (!isEnd) {
                clearTimeout(endTimer);
                endTimer = 0;
                isEndShown = false;
            } else if (!endTimer) {
                endTimer = setTimeout(() => {
                    isEndShown = true;
                    party.redraw();
                    drawCover();
                }, END_DELAY_MS);
            }
            byId('scores').dataset.out = latest.players
                .flatMap(({ out }, seat) => (out ? [seat] : [])).join(' ');
            for (const option of playersEl.options) {
                option.disabled = isLocal() && Number(option.value) > MOST_SHARING;
            }
            drawCover();
            drawHint();
        }

        function drawCover() {
            const isPaused = isPlaying() && info.mode !== 'online' && isHeld;
            const canStart = isEndShown && !newGameEl.hidden && !newGameEl.disabled;
            coverEl.hidden = info.isWaiting || !(isPaused || canStart);
            coverEl.classList.toggle('cover-end', !isPaused);
            const title = !isPaused ? newGameEl.textContent : latest.steps ? 'Resume' : 'Play';
            byId('cover-title').textContent = title;
            const isCounting = isPlaying() && !isPaused && latest.wait > 0;
            countEl.hidden = !isCounting;
            const count = String(Math.ceil((latest.wait * tickMs) / 1000));
            if (countEl.textContent !== count) {
                countEl.textContent = count;
            }
        }

        function drawHint() {
            const isTall = innerHeight >= innerWidth;
            const keys = isLocal() ? 'Player 1 uses WASD, Player 2 the arrow keys.'
                : 'Steer with the arrow keys, WASD or swipes. P pauses.';
            const touch = isLocal()
                ? `Player 1 swipes the ${isTall ? 'bottom' : 'left'} half, Player 2 the ${isTall ? 'top' : 'right'}.`
                : 'Swipe anywhere to steer.';
            byId('hint').querySelector('.key-hint').textContent = keys;
            byId('hint').querySelector('.touch-hint').textContent = touch;
        }

        // ----- What is happening -----

        function describe({ result, names, viewer }) {
            if (result) {
                const winners = result.winners.map((seat) => names[seat]);
                const isOne = winners.length === 1 && winners[0] !== 'You';
                return `${Party.joinNames(winners)} ${isOne ? 'wins' : 'win'}! ${result.reason}`.trim();
            }
            const color = `You are ${COLORS[viewer].name}.`;
            return latest.players[viewer].out && !isLocal() ? 'You are out.'
                : latest.wait ? `Get ready. ${isLocal() ? '' : color}`
                    : isLocal() ? '' : color;
        }

        // Tells how whoever went out last did.
        function note({ names, isWaiting }) {
            const outs = latest.players.flatMap(({ out }, seat) => (out ? [{ ...out, seat }] : []));
            if (isWaiting || !outs.length) {
                return '';
            }
            const at = Math.max(...outs.map((out) => out.at));
            const last = outs.filter((out) => out.at === at);
            const [first, second] = last;
            if (last.length === 2 && first.why === second.seat && second.why === first.seat) {
                return `${Party.joinNames([names[first.seat], names[second.seat]])} hit each other.`;
            }
            return last.slice(0, 2).map(({ seat, why }) => {
                const isYou = names[seat] === 'You';
                const what = why === 'wall' ? 'hit the wall'
                    : why === 'self' ? `hit ${isYou ? 'your' : 'their'} own ${game.body}`
                        : why === 'left' ? 'left'
                            : `hit ${names[why] === 'You' ? 'you' : names[why]}`;
                return `${names[seat]} ${what}.`;
            }).join(' ');
        }

        // ----- Steering -----

        // The latest turn asked for: { seat, dir, until }.
        let turn = null;
        let sent = [];

        function steer(dir, seat) {
            const now = performance.now();
            sent = sent.filter((time) => now - time < TURNS_MS);
            if (!isPlaying() || sent.length >= MOST_TURNS) {
                return;
            }
            release();
            const mover = isLocal() ? seat : info.me;
            if (latest.players[mover].out) {
                return;
            }
            sent.push(now);
            party.play(dir, mover);
            turn = { seat: mover, dir, until: now + TURN_SHOWN_MS };
        }

        document.addEventListener('keydown', (event) => {
            if (event.ctrlKey || event.altKey || event.metaKey || GameHub.isPopupOpen()
                || event.target.closest('input, select')) {
                return;
            }
            const isArrow = Object.hasOwn(ARROWS, event.code);
            const isLetter = Object.hasOwn(LETTERS, event.code);
            if (isArrow || isLetter) {
                event.preventDefault();
                if (!event.repeat) {
                    steer(isArrow ? ARROWS[event.code] : LETTERS[event.code], isArrow ? 1 : 0);
                }
            } else if ((event.code === 'KeyP' || event.code === 'Escape') && !event.repeat) {
                if (isHeld) {
                    release();
                } else {
                    hold();
                }
            } else if ((event.code === 'Space' || event.code === 'Enter') && !coverEl.hidden
                && event.target === document.body) {
                event.preventDefault();
                coverEl.click();
            }
        });

        // Fingers on the page, with where each last steered and which way.
        const fingers = new Map();

        document.addEventListener('pointerdown', (event) => {
            const control = event.target.closest('button, select, a, input, .lobby');
            if (event.pointerType === 'mouse' || GameHub.isPopupOpen()
                || (control && control !== coverEl)) {
                return;
            }
            const isTall = innerHeight >= innerWidth;
            const isSecond = isTall ? event.clientY < innerHeight / 2 : event.clientX > innerWidth / 2;
            fingers.set(event.pointerId, {
                x: event.clientX, y: event.clientY, dir: null, seat: isSecond ? 1 : 0,
            });
        });

        document.addEventListener('pointermove', (event) => {
            const finger = fingers.get(event.pointerId);
            if (!finger) {
                return;
            }
            const right = event.clientX - finger.x;
            const down = event.clientY - finger.y;
            if (Math.max(Math.abs(right), Math.abs(down)) < SWIPE_DISTANCE) {
                return;
            }
            const isAcross = Math.abs(right) > Math.abs(down);
            const dir = isAcross ? (right > 0 ? 1 : 3) : (down > 0 ? 2 : 0);
            finger.x = event.clientX;
            finger.y = event.clientY;
            // A long swipe is still only one turn.
            if (dir !== finger.dir) {
                finger.dir = dir;
                steer(dir, finger.seat);
            }
        });

        for (const type of ['pointerup', 'pointercancel']) {
            document.addEventListener(type, (event) => fingers.delete(event.pointerId));
        }

        // ----- Starting -----

        const isCount = (value) => Number.isInteger(value) && value >= 0;
        const isCell = (value) => isCount(value) && value < SIZE * SIZE;
        const isDir = (value) => isCount(value) && value < 4;

        function isValidState(state, count) {
            const players = state.snakes ?? state.riders;
            return players.length === count
                && [state.ticks, state.wait, state.steps].every(isCount)
                && (state.foods ?? []).every(isCell)
                && (state.winners === null || state.winners.every((seat) => seat < count))
                && players.every(({
                    cells, dir, turns, grow = 0, grace, out,
                }) => cells.every(isCell) && (cells.length > 1 || out) && isDir(dir)
                    && turns.every(isDir) && isCount(grow) && grace >= 0
                    && (out === null || isCount(out.at)));
        }

        function hear(before, now) {
            const old = rules.read(before.view);
            const view = rules.read(now.view);
            const secondsOf = ({ wait }) => Math.ceil((wait * tickMs) / 1000);
            if (view.wait) {
                if (secondsOf(view) !== secondsOf(old)) {
                    Sound.tick();
                }
                return;
            }
            if (old.wait) {
                Sound.go();
            }
            const isMe = (seat) => isLocal() || seat === now.viewer;
            const outs = view.players.flatMap(({ out }, seat) => (
                out && !old.players[seat].out ? [seat] : []));
            if (outs.some(isMe)) {
                Sound.boom();
            } else if (outs.length) {
                Sound.capture();
            }
            if (view.players.some(({ cells }, seat) => isMe(seat) && old.foods?.includes(cells[0]))) {
                Sound.bite();
            }
            // The walls have moved in.
            if (rules.closedRings?.(view.steps) > rules.closedRings?.(old.steps)) {
                Sound.alert();
            }
        }

        const party = Party.createGame({
            name: game.name,
            hear,
            // Everyone plays at once.
            isTurn: () => false,
            rules: heldRules,
            chooseMove: game.chooseMove,
            draw,
            describe,
            note,
            isValidState,
            score: ({ wins }, seat) => `${wins[seat]} won`,
        });

        coverEl.addEventListener('click', () => {
            if (isEndShown) {
                newGameEl.click();
            } else {
                release();
            }
        });
        newGameEl.addEventListener('click', () => {
            isHeld = false;
            mustCount = false;
            newGameEl.blur();
        });
        for (const select of [modeEl, playersEl]) {
            select.addEventListener('focus', hold);
            select.addEventListener('change', () => {
                isHeld = true;
                // Otherwise the arrow keys would change it again.
                select.blur();
                if (modeEl.value === 'local' && Number(playersEl.value) > MOST_SHARING) {
                    playersEl.value = MOST_SHARING;
                    playersEl.dispatchEvent(new Event('change'));
                } else {
                    party.redraw();
                }
            });
        }
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                hold();
            }
        });
        window.addEventListener('blur', hold);
        new ResizeObserver(() => {
            isStale = true;
            if (info) {
                drawHint();
            }
        }).observe(canvasEl);
        requestAnimationFrame(frame);
    }

    return { createPage, COLORS, between };
})();
