(() => {
    'use strict';

    const Rules = globalThis.TriosRules;
    const TICK_MS = 100;

    const byId = (id) => document.getElementById(id);
    const minisEl = byId('minis');
    const deckEl = byId('deck');
    const hintEl = byId('hint');
    const cardsEl = byId('cards');
    const callersEl = byId('callers');
    const helpEl = byId('help');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // ----- Computer player -----

    // How many seconds one takes to find a trio: at least, and at most. More of
    // them would find one sooner, so each takes longer.
    const SECONDS = { easy: [22, 60], hard: [7, 20] };

    // What each is thinking about, by seat: { key, ticks }.
    const thoughts = new Map();

    // This is asked before every tick, so a computer waits by counting them.
    function chooseMove(view, seat, level) {
        const key = `${level} ${view.table}`;
        const thought = thoughts.get(seat);
        if (thought?.key !== key) {
            const [least, most] = SECONDS[level];
            const share = (view.count - 1) ** 0.7;
            const seconds = (least + Math.random() * (most - least)) * share;
            thoughts.set(seat, { key, ticks: Math.round((seconds * 1000) / TICK_MS) });
            return null;
        }
        thought.ticks--;
        return thought.ticks > 0 ? null : pickOne(Rules.findTrios(view.table));
    }

    // ----- Pictures -----

    const COLORS = ['black', 'blue', 'orange'];
    const SHAPES = ['star', 'heart', 'triangle'];
    const FILLS = ['solid', 'striped', 'empty'];
    const FEATURE_NAMES = ['number', 'color', 'shape', 'filling'];

    // Each fits in a square from -10 to 10.
    const PATHS = {
        star: 'M0-9.5 2.9-3.6 9.4-2.7 4.7 1.9 5.8 8.4 0 5.4-5.8 8.4-4.7 1.9-9.4-2.7-2.9-3.6Z',
        heart: 'M0 8.6C-5.5 4.6-9.3.9-9.3-3.4-9.3-6.6-7-8.6-4.4-8.6-2.5-8.6-.9-7.6 0-5.8.9-7.6 2.5-8.6 4.4-8.6 7-8.6 9.3-6.6 9.3-3.4 9.3.9 5.5 4.6 0 8.6Z',
        triangle: 'M0-8.4 9.4 8H-9.4Z',
    };

    const describeFeatures = (card) => {
        const [count, color, shape, fill] = Rules.featuresOf(card);
        return {
            count: count + 1, color: COLORS[color], shape: SHAPES[shape], fill: FILLS[fill],
        };
    };

    function nameCard(card) {
        const { count, color, shape, fill } = describeFeatures(card);
        return `${count} ${fill} ${color} ${shape}${count > 1 ? 's' : ''}`;
    }

    // Stripes for each color, used by every card on the page.
    const patternsEl = document.createElement('div');
    patternsEl.className = 'patterns';
    patternsEl.innerHTML = `<svg width="0" height="0" aria-hidden="true"><defs>${COLORS.map((color) => `
        <pattern id="stripes-${color}" class="${color}" width="3.4" height="3.4"
            patternUnits="userSpaceOnUse"><path class="stripe" d="M0 1H3.4"/></pattern>`).join('')}
        </defs></svg>`;
    document.body.append(patternsEl);

    function drawCard(card) {
        const { count, color, shape, fill } = describeFeatures(card);
        const shapes = Array.from({ length: count }, (_, i) => (
            `<path transform="translate(${(i - (count - 1) / 2) * 22} 0)" d="${PATHS[shape]}"/>`));
        const paint = fill === 'striped' ? ` style="fill:url(#stripes-${color})"` : '';
        return `<svg viewBox="-34 -14 68 28" aria-hidden="true"><g class="${color} ${fill}"${paint}>${
            shapes.join('')}</g></svg>`;
    }

    // ----- Page state -----

    let info = null;
    let picked = [];
    // Cards shown by the hint, and how many of the trio to show.
    let hinted = [];
    // On a shared device, who said they had found one.
    let caller = null;
    let callerTimer = 0;
    // A trio sent to the room, until it answers.
    let sent = null;
    let isLate = false;
    // What is on the page, to leave it alone when nothing has changed.
    let drawnCards = [];
    let drawnKey = '';

    // Someone who takes longer than this to tap their cards lets the others in.
    const CALL_MS = 10 * 1000;

    const isShared = () => info.mode === 'local';
    const canPick = () => info.canPlay && (!isShared() || caller !== null);

    // ----- Drawing -----

    const cardEls = new Map();

    function createCard(card) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'card';
        button.innerHTML = drawCard(card);
        button.setAttribute('aria-label', nameCard(card));
        button.addEventListener('click', () => tapCard(card));
        return button;
    }

    // Finds the number of columns that shows the shapes largest.
    function countColumns(count) {
        const { clientWidth, clientHeight } = cardsEl;
        const sizeFor = (columns) => Math.min(
            clientWidth / columns / 68, clientHeight / Math.ceil(count / columns) / 36);
        return [3, 4, 5, 6, 7].reduce((best, columns) => (
            sizeFor(columns) > sizeFor(best) * 1.02 ? columns : best));
    }

    function drawCards() {
        const { view: { table } } = info;
        if (table.join() !== drawnCards.join()) {
            const focused = [...cardEls].find(([, el]) => el === document.activeElement)?.[0];
            const place = drawnCards.indexOf(focused);
            const isFirst = !drawnCards.some((card) => table.includes(card));
            for (const card of [...cardEls.keys()].filter((old) => !table.includes(old))) {
                cardEls.delete(card);
            }
            table.forEach((card) => {
                if (!cardEls.has(card)) {
                    const el = createCard(card);
                    el.classList.toggle('fresh', !isFirst);
                    cardEls.set(card, el);
                }
            });
            cardsEl.replaceChildren(...table.map((card) => cardEls.get(card)));
            drawnCards = table;
            if (focused !== undefined) {
                cardEls.get(table.includes(focused) ? focused
                    : table[Math.min(place, table.length - 1)])?.focus();
            }
        }
        cardsEl.style.setProperty('--columns', countColumns(table.length));
        for (const [card, el] of cardEls) {
            el.classList.toggle('picked', picked.includes(card));
            el.classList.toggle('hinted', hinted.includes(card));
            el.setAttribute('aria-pressed', picked.includes(card));
        }
    }

    function drawLatest() {
        const { view: { latest, deck }, mode, result } = info;
        minisEl.innerHTML = latest ? `<span class="mark">${latest.isRight ? '✓' : '✗'}</span>${
            latest.cards.map((card) => `<span class="mini">${drawCard(card)}</span>`).join('')}` : '';
        minisEl.classList.toggle('wrong', Boolean(latest) && !latest.isRight);
        minisEl.setAttribute('aria-label', latest
            ? `Last cards chosen: ${latest.cards.map(nameCard).join(', ')}` : 'Nothing found yet');
        deckEl.textContent = `${deck} left`;
        hintEl.hidden = mode === 'online' || Boolean(result);
    }

    function drawCallers() {
        callersEl.hidden = !isShared() || Boolean(info.result);
        if (callersEl.hidden) {
            return;
        }
        if (callersEl.children.length !== info.count) {
            callersEl.replaceChildren(...info.names.map((name, seat) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'caller';
                button.textContent = `P${seat + 1}`;
                button.setAttribute('aria-label', name);
                button.addEventListener('click', () => call(seat));
                return button;
            }));
        }
        [...callersEl.children].forEach((button, seat) => {
            button.classList.toggle('calling', seat === caller);
            button.setAttribute('aria-pressed', seat === caller);
            button.disabled = caller !== null && caller !== seat;
        });
    }

    function draw(next) {
        const { view } = next;
        if (sent && view.claims !== sent.claims) {
            // The room has answered. If it was someone else's claim that took one
            // of these cards, this one doesn't count.
            isLate = view.latest.seat !== next.viewer
                && !sent.cards.every((card) => view.table.includes(card));
            sent = null;
        } else if (!sent && info && view.claims !== info.view.claims) {
            isLate = false;
        }
        info = next;
        if (!info.canPlay || (!isShared() && caller !== null)) {
            setCaller(null);
        }
        picked = picked.filter((card) => view.table.includes(card));
        hinted = hinted.every((card) => view.table.includes(card)) ? hinted : [];
        const key = JSON.stringify([view.table, view.claims, view.out, picked, hinted, caller, info.mode,
            info.count, Boolean(info.result), info.canPlay, cardsEl.clientWidth, cardsEl.clientHeight]);
        if (key === drawnKey) {
            return;
        }
        drawnKey = key;
        helpEl.textContent = isShared() ? 'Tap your name, then three cards.' : 'Tap three cards.';
        drawLatest();
        drawCallers();
        drawCards();
    }

    // ----- Words -----

    function describe({ view: { latest }, names, result }) {
        if (result) {
            return undefined;
        }
        if (caller !== null) {
            return `${names[caller]}, tap three cards.`;
        }
        if (!latest) {
            return isShared() ? 'Tap your name when you see a trio.' : 'Find a trio.';
        }
        if (isLate) {
            return `Too late! ${names[latest.seat]} got there first.`;
        }
        const name = names[latest.seat];
        const [misfit] = Rules.misfits(latest.cards);
        return latest.isRight ? `${name} found a trio!`
            : `${name} lost a point: only two of those share a ${FEATURE_NAMES[misfit]}.`;
    }

    // ----- Input -----

    function setCaller(seat) {
        caller = seat;
        clearTimeout(callerTimer);
        if (seat !== null) {
            callerTimer = setTimeout(() => {
                picked = [];
                setCaller(null);
                party.redraw();
            }, CALL_MS);
        }
    }

    function call(seat) {
        picked = [];
        setCaller(caller === seat ? null : seat);
        party.redraw();
    }

    function tapCard(card) {
        if (!canPick() || sent) {
            return;
        }
        picked = picked.includes(card) ? picked.filter((other) => other !== card) : [...picked, card];
        if (picked.length === 3) {
            const cards = picked;
            picked = [];
            if (info.mode === 'online') {
                sent = { cards, claims: info.view.claims };
                setTimeout(forgetSent, SENT_MS, sent);
            }
            const seat = caller;
            setCaller(null);
            party.play(cards, seat ?? undefined);
        }
        party.redraw();
    }

    // If the connection dropped, the room may never have heard.
    const SENT_MS = 4000;

    function forgetSent(old) {
        if (sent === old) {
            sent = null;
        }
    }

    hintEl.addEventListener('click', () => {
        const trio = hinted.length ? Rules.findTrios(info.view.table)
            .find((cards) => hinted.every((card) => cards.includes(card)))
            : pickOne(Rules.findTrios(info.view.table));
        // One card at a time, but not the last.
        hinted = trio.slice(0, Math.min(2, hinted.length + 1));
        party.redraw();
    });

    cardsEl.addEventListener('keydown', (event) => {
        const columns = Number(cardsEl.style.getPropertyValue('--columns'));
        const step = {
            ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns,
        }[event.key];
        const place = [...cardsEl.children].indexOf(document.activeElement);
        if (step && place >= 0) {
            event.preventDefault();
            cardsEl.children[place + step]?.focus();
        }
    });

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Trios',
        message: 'Cards have a number, a color, a shape and a filling. In a trio, each of those is '
            + 'the same on all three cards, or different on all three. If just two share one, it isn\'t a trio.\n'
            + 'Everyone looks at once. A trio scores a point, and a wrong one costs a point.\n'
            + 'More cards are dealt if there is no trio. The most points wins when none are left.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    // Checks that a saved game has no card twice, and that it can go on.
    function isValidState(state, count) {
        const cards = [...state.table, ...state.deck];
        const isCard = (card) => Number.isInteger(card) && card >= 0 && card < Rules.CARDS;
        return state.count === count && state.scores.length === count
            && state.scores.every(Number.isInteger) && Number.isInteger(state.claims)
            && state.out.length === count && state.out.every((isOut) => isOut === false)
            && cards.every(isCard) && new Set(cards).size === cards.length
            && state.isOver === (Rules.findTrios(state.table).length === 0)
            && (state.latest === null || (state.latest.cards.length === 3
                && state.latest.cards.every(isCard) && state.latest.seat < count));
    }

    function hear({ view: before }, { view, viewer, mode }) {
        const { latest } = view;
        if (view.claims === before.claims) {
            return;
        }
        if (!latest) {
            Sound.card(5);
        } else if (mode === 'local' || latest.seat === viewer) {
            (latest.isRight ? Sound.good : Sound.bad)();
        } else if (latest.isRight) {
            Sound.lost();
        }
    }

    const party = Party.createGame({
        name: 'trios',
        hear,
        // Everyone plays at once.
        isTurn: () => false,
        // Ticks let the computers look at the same time as everyone else. The
        // rooms only have people, so they don't need them.
        rules: { ...Rules, tickMs: TICK_MS, tick: (state) => state },
        isLong: ({ view }) => view.claims > 0,
        score: ({ view }, seat) => view.scores[seat],
        draw,
        chooseMove,
        describe,
        isValidState,
    });

    new ResizeObserver(() => {
        if (info) {
            party.redraw();
        }
    }).observe(byId('board'));
})();
