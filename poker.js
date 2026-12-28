(() => {
    'use strict';

    const Rules = globalThis.PokerRules;

    const SUITS = ['♠', '♥', '♣', '♦'];
    const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds'];
    // By rank, from 2 up to 14 for the ace.
    const RANKS = ['', '', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    const RANK_NAMES = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
        'ten', 'jack', 'queen', 'king', 'ace'];
    // Stops phones from drawing the suits as emoji.
    const AS_TEXT = '︎';

    const byId = (id) => document.getElementById(id);
    const gameEl = byId('game');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    // The same as in poker.css.
    const SUSPENSE_MS = 700;
    const seatsEl = byId('seats');
    const mineEl = byId('mine');
    const sharedEl = byId('shared');
    const potEl = byId('pot');
    const outcomeEl = byId('outcome');
    const dockEl = byId('dock');
    const sizesEl = byId('sizes');
    const raisingEl = byId('raising');
    const choicesEl = byId('choices');
    const foldEl = byId('fold');
    const stayEl = byId('stay');
    const raiseEl = byId('raise');
    const sliderEl = byId('slider');
    const confirmEl = byId('confirm');
    const nextEl = byId('next');

    const sum = (list) => list.reduce((total, value) => total + value, 0);

    // ----- Computer player -----

    // How many times each level plays the hand out to judge it.
    const HARD_SAMPLES = 500;
    const EASY_SAMPLES = 60;
    // How far the easy computer can misjudge its chances.
    const EASY_ERROR = 0.22;
    // Hands with fewer big blinds than this are played all in or not at all.
    const SHORT_STACK = 8;
    // How long computers show the cards for once this player is out.
    const LOOK_MS = 3000;

    // It works only from its own view.
    function chooseMove(view, seat, level) {
        if (view.end) {
            // Only the first one waits.
            const mustWait = view.chips[0] === 0 && !view.ready.some(Boolean);
            return mustWait ? new Promise((resolve) => {
                setTimeout(() => resolve('next'), LOOK_MS);
            }) : 'next';
        }
        return level === 'easy' ? chooseEasy(view, seat) : chooseHard(view, seat);
    }

    // Roughly how good two cards are before the others come, from 0 to about 50.
    function holeValue([a, b]) {
        const high = Math.max(Rules.rankOf(a), Rules.rankOf(b));
        const low = Math.min(Rules.rankOf(a), Rules.rankOf(b));
        const gap = high - low;
        return gap === 0 ? 22 + high * 2
            : high * 1.5 + low + (Rules.suitOf(a) === Rules.suitOf(b) ? 4 : 0) + Math.max(0, 4 - gap);
    }

    // The share of the pot this hand would win on average, found by dealing random
    // cards to everyone else. Those who raised are given the better of two hands.
    function estimate(view, seat, samples) {
        const known = [...view.cards[seat], ...view.board];
        const unseen = Array.from({ length: 52 }, (_, card) => card)
            .filter((card) => !known.includes(card));
        const rivals = Rules.liveSeats(view).filter((other) => other !== seat)
            .map((other) => ['bet', 'raise'].includes(view.did[other]?.type));
        let share = 0;
        for (let i = 0; i < samples; i++) {
            let used = 0;
            const take = () => {
                const j = used + Math.floor(Math.random() * (unseen.length - used));
                [unseen[used], unseen[j]] = [unseen[j], unseen[used]];
                return unseen[used++];
            };
            const hands = rivals.map((isStrong) => {
                const hand = [take(), take()];
                const other = isStrong ? [take(), take()] : hand;
                return holeValue(other) > holeValue(hand) ? other : hand;
            });
            const board = [...view.board];
            while (board.length < 5) {
                board.push(take());
            }
            const mine = Rules.rankHand([...view.cards[seat], ...board]);
            const values = hands.map((hand) => Rules.rankHand([...hand, ...board]));
            if (values.every((value) => value <= mine)) {
                share += 1 / (1 + values.filter((value) => value === mine).length);
            }
        }
        return share / samples;
    }

    // A raise by part of the pot, kept to what is allowed. Goes all in rather than
    // leave only a little behind.
    function raiseBy(view, seat, part) {
        const { call, least, most } = Rules.optionsFor(view, seat);
        const { small } = Rules.blindsFor(view.hand);
        const pot = sum(view.paid) + call;
        const wanted = Math.round((view.level + pot * part) / small) * small;
        const to = Math.min(most, Math.max(least, wanted));
        return { raise: to > most * 0.7 ? most : to };
    }

    function chooseEasy(view, seat) {
        const { call, canRaise } = Rules.optionsFor(view, seat);
        const rivals = Rules.liveSeats(view).length - 1;
        const chance = estimate(view, seat, EASY_SAMPLES) + (Math.random() * 2 - 1) * EASY_ERROR;
        const isKeen = chance > 1.5 / (rivals + 1);
        if (canRaise && Math.random() < (isKeen ? 0.35 : 0.05)) {
            return raiseBy(view, seat, 0.3 + Math.random() * 0.5);
        }
        if (call === 0) {
            return 'check';
        }
        // It hates to fold, but not for everything it has.
        const price = call / (sum(view.paid) + call);
        const isBig = call > view.chips[seat] * 0.5;
        return chance > price * (isBig ? 1 : 0.6) ? 'call' : 'fold';
    }

    function chooseHard(view, seat) {
        const { call, canRaise, most } = Rules.optionsFor(view, seat);
        const rivals = Rules.liveSeats(view).length - 1;
        const fair = 1 / (rivals + 1);
        const chance = estimate(view, seat, HARD_SAMPLES);
        const pot = sum(view.paid);
        const price = call / (pot + call);
        const { big } = Rules.blindsFor(view.hand);
        if (canRaise && view.street === 0 && view.chips[seat] < big * SHORT_STACK) {
            return chance > Math.max(fair * 1.25, price) ? { raise: most }
                : call === 0 ? 'check' : chance > price + 0.02 ? 'call' : 'fold';
        }
        const wantsRaise = call === 0 ? chance > Math.min(0.62, fair * 1.5)
            : chance > Math.max(0.55, fair * 1.7, price + 0.15);
        if (canRaise && wantsRaise && Math.random() < 0.8) {
            return raiseBy(view, seat, 0.45 + Math.random() * 0.45);
        }
        if (call === 0) {
            const isBluff = canRaise && rivals <= 2 && view.street > 0 && Math.random() < 0.12;
            return isBluff ? raiseBy(view, seat, 0.5) : 'check';
        }
        // Calling a lot of chips needs a clearer reason.
        const margin = 0.02 + 0.08 * (call / (call + view.chips[seat]));
        return chance > price + margin ? 'call' : 'fold';
    }

    // ----- Saved games -----

    const isCount = (value) => Number.isInteger(value) && value >= 0;
    const isFlag = (value) => typeof value === 'boolean';
    const isListOf = (list, length, check) => Array.isArray(list) && list.length === length
        && list.every(check);

    function isValidState(state, count) {
        const isSeat = (value) => isCount(value) && value < count;
        const isDid = (did) => did === null || (typeof did.type === 'string' && isCount(did.amount)
            && isFlag(did.isAllIn) && isCount(did.street));
        const isPot = ({ amount, seats, winners }) => isCount(amount)
            && [seats, winners].every((list) => list.length > 0 && list.every(isSeat));
        const { end, cards, board, deck, chips } = state;
        const all = [...cards.flat(), ...board, ...deck];
        const inPot = end ? 0 : sum(state.paid);
        return state.count === count && isSeat(state.starter) && isSeat(state.button)
            && isCount(state.hand) && state.hand > 0 && isSeat(state.bigSeat)
            && [chips, state.bets, state.paid].every((list) => isListOf(list, count, isCount))
            && [state.gone, state.folded, state.ready].every((list) => isListOf(list, count, isFlag))
            && isListOf(state.acted, count, (value) => value === null || isCount(value))
            && isListOf(state.did, count, isDid)
            && isListOf(cards, count, (hand) => [0, 2].includes(hand.length))
            && isListOf(all, 52, (card) => isCount(card) && card < 52) && new Set(all).size === 52
            && isCount(state.street) && board.length === [0, 3, 4, 5][state.street]
            && isCount(state.level) && isCount(state.minRaise) && isCount(state.removed)
            && sum(chips) + state.removed + inPot === count * Rules.START_CHIPS
            && (state.refund === null || (isSeat(state.refund.seat) && isCount(state.refund.amount)))
            && (end ? end.pots.every(isPot) && isListOf(end.won, count, isCount)
                && isListOf(end.shown, count, isFlag)
                : isSeat(state.turn) && !state.folded[state.turn] && chips[state.turn] > 0);
    }

    // ----- Words -----

    const formatChips = (amount) => amount.toLocaleString('en-US');

    const plural = (rank) => `${RANK_NAMES[rank]}${rank === 6 ? 'es' : 's'}`;

    // Such as 'two pair, kings and nines'.
    function describeHand(value) {
        const [a, b] = [16, 12].map((shift) => (value >> shift) & 15);
        return [
            () => `${RANK_NAMES[a]} high`,
            () => `a pair of ${plural(a)}`,
            () => `two pair, ${plural(a)} and ${plural(b)}`,
            () => `three ${plural(a)}`,
            () => `a straight, ${RANK_NAMES[a]} high`,
            () => `a flush, ${RANK_NAMES[a]} high`,
            () => `a full house, ${plural(a)} full of ${plural(b)}`,
            () => `four ${plural(a)}`,
            () => (a === 14 ? 'a royal flush' : `a straight flush, ${RANK_NAMES[a]} high`),
        ][Rules.kindOf(value)]();
    }

    // Before the board there are only two cards, which rankHand can't judge.
    function describeOwn(cards, board) {
        if (board.length) {
            return describeHand(Rules.rankHand([...cards, ...board]));
        }
        const [high, low] = cards.map(Rules.rankOf).sort((a, b) => b - a);
        return high === low ? `a pair of ${plural(high)}` : `${RANK_NAMES[high]} high`;
    }

    function describeDid(did) {
        if (!did) {
            return '';
        }
        const amount = formatChips(did.amount);
        if (did.isAllIn) {
            return did.type === 'call' ? `Call ${amount}, all in` : `All in, ${amount}`;
        }
        return {
            blind: `Blind ${amount}`,
            fold: 'Fold',
            check: 'Check',
            call: `Call ${amount}`,
            bet: `Bet ${amount}`,
            raise: `Raise to ${amount}`,
        }[did.type];
    }

    // ----- Drawing cards -----

    function make(tag, className, text = '') {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = text;
        return el;
    }

    const nameCard = (card) => `${RANK_NAMES[Rules.rankOf(card)]} of ${SUIT_NAMES[Rules.suitOf(card)]}`;

    // A card, or the back of one if it is null.
    function makeCard(card, className = '') {
        const el = make('span', `card ${className}`);
        if (card === null) {
            el.classList.add('down');
            return el;
        }
        const suit = SUITS[Rules.suitOf(card)] + AS_TEXT;
        el.classList.toggle('red', Rules.suitOf(card) % 2 === 1);
        el.append(make('span', 'corner', RANKS[Rules.rankOf(card)]), make('span', 'pip', suit));
        return el;
    }

    // ----- Drawing the table -----

    let info = null;
    // How many cards of the board have been shown for which hand, so that only new
    // ones are dealt out.
    let dealt = { hand: 0, count: 0 };
    let suspenseTimer = 0;

    // What this device should show, or null for hidden cards. On a shared device
    // everyone is looking at the end of a hand, so nobody's own cards are special.
    function cardsOf(seat) {
        const { view, mode } = info;
        const cards = view.cards[seat];
        return mode === 'local' && view.end && !view.end.shown[seat] ? null : cards;
    }

    // The cards in the best winning hand on show, to point them out.
    function bestCards() {
        const { view } = info;
        const winner = view.end ? view.end.pots.at(0).winners[0] : -1;
        return view.end?.shown[winner] ? Rules.bestFive([...view.cards[winner], ...view.board]) : [];
    }

    function fillSeat(el, seat, best) {
        const { view, names, result, viewer } = info;
        const { end } = view;
        const isBust = view.chips[seat] === 0 && (end || view.folded[seat]);
        const cards = cardsOf(seat);
        const isShown = Boolean(end?.shown[seat]);
        el.classList.toggle('next', !result && !end && Rules.canAct(view, seat));
        el.classList.toggle('folded', view.folded[seat]);
        el.classList.toggle('winner', Boolean(end?.won[seat]));
        const name = make('div', 'seat-name');
        name.append(make('span', '', names[seat]));
        name.title = names[seat];
        const hand = make('div', 'seat-cards');
        const isPlaying = !view.folded[seat] || (seat === viewer && cards?.length);
        if (isPlaying && (!end || cards)) {
            const shown = cards || [null, null];
            hand.append(...shown.map((card) => makeCard(card, best.includes(card) ? 'best' : '')));
            hand.setAttribute('role', 'img');
            hand.setAttribute('aria-label', cards ? cards.map(nameCard).join(' and ') : 'Two hidden cards');
        }
        const chips = make('div', 'seat-chips', formatChips(view.chips[seat]));
        if (view.button === seat) {
            const button = make('span', 'dealer', 'D');
            button.title = 'Dealer';
            name.append(button);
        }
        const did = view.did[seat];
        const text = view.gone[seat] ? 'Left'
            : isShown ? Rules.HAND_NAMES[Rules.kindOf(Rules.rankHand([...cards, ...view.board]))]
                : isBust && !did ? 'Out'
                    : end && !view.folded[seat] ? (end.shown.some(Boolean) ? 'Mucks' : 'Wins')
                        : describeDid(did);
        const didEl = make('div', 'seat-did', text);
        didEl.classList.toggle('old', !end && did?.type !== 'fold' && !did?.isAllIn
            && did?.street !== view.street);
        el.replaceChildren(name, chips, didEl, hand);
    }

    // Everyone else, starting with whoever is next after this player.
    function drawSeats() {
        const { count, viewer, view } = info;
        const best = bestCards();
        const others = Array.from({ length: count - 1 }, (_, i) => (viewer + 1 + i) % count);
        const isWide = seatsEl.clientWidth > 700;
        seatsEl.style.setProperty('--across', isWide || others.length < 4 ? others.length : 3);
        seatsEl.replaceChildren(...others.map((seat) => {
            const el = make('div', 'seat');
            fillSeat(el, seat, best);
            return el;
        }));
        fillSeat(mineEl, viewer, best);
        const cards = cardsOf(viewer);
        if (!view.end && cards?.length && !view.folded[viewer]) {
            mineEl.append(make('div', 'my-hand', `You have ${describeOwn(cards, view.board)}`));
        }
    }

    // When betting stops early, the last cards turn up slowly and who won is hidden
    // until they are all there.
    function startSuspense(cards) {
        clearTimeout(suspenseTimer);
        gameEl.classList.add('suspense');
        suspenseTimer = setTimeout(stopSuspense, cards * SUSPENSE_MS);
    }

    function stopSuspense() {
        clearTimeout(suspenseTimer);
        gameEl.classList.remove('suspense');
    }

    function drawShared() {
        const { view } = info;
        // The cards still being turned up are left alone.
        if (view.end && dealt.hand === view.hand && gameEl.classList.contains('suspense')) {
            return;
        }
        const best = bestCards();
        const before = dealt.hand === view.hand ? dealt.count : 0;
        const fresh = view.board.length - before;
        if (!view.end) {
            stopSuspense();
        } else if (dealt.hand === view.hand && fresh > 1 && !reducedMotion.matches) {
            startSuspense(fresh);
        }
        sharedEl.replaceChildren(...Array.from({ length: 5 }, (_, i) => {
            const card = view.board[i];
            if (card === undefined) {
                return make('span', 'card empty');
            }
            const el = makeCard(card, best.includes(card) ? 'best' : '');
            if (i >= before) {
                el.classList.add('fresh');
                el.style.setProperty('--order', i - before);
            }
            return el;
        }));
        sharedEl.setAttribute('aria-label', view.board.length
            ? `On the table: ${view.board.map(nameCard).join(', ')}` : 'No cards on the table yet');
        dealt = { hand: view.hand, count: view.board.length };
    }

    // One line for each pot, with those won by the same players put together.
    function describeOutcome() {
        const { view, names } = info;
        const { pots, shown } = view.end;
        const withHand = (seat) => (shown[seat]
            ? ` with ${describeHand(Rules.rankHand([...view.cards[seat], ...view.board]))}` : '');
        const wins = (seat, amount) => `${names[seat]} ${names[seat] === 'You' ? 'win' : 'wins'} ${
            formatChips(amount)}${withHand(seat)}.`;
        const groups = new Map();
        for (const { amount, winners } of pots) {
            const key = winners.join();
            groups.set(key, { winners, amount: amount + (groups.get(key)?.amount || 0) });
        }
        return [...groups.values()].map(({ amount, winners }, i) => {
            const title = groups.size === 1 ? '' : i === 0 ? 'Main pot: ' : 'Side pot: ';
            return title + (winners.length === 1 ? wins(winners[0], amount)
                : `${Party.joinNames(winners.map((seat) => names[seat]))} split ${formatChips(amount)}${
                    withHand(winners[0])}.`);
        });
    }

    function drawMiddle() {
        const { view } = info;
        const { small, big } = Rules.blindsFor(view.hand);
        const left = Rules.HANDS_PER_LEVEL - ((view.hand - 1) % Rules.HANDS_PER_LEVEL);
        const lines = view.end ? describeOutcome() : [];
        potEl.replaceChildren(
            make('strong', '', view.end ? '' : `Pot ${formatChips(sum(view.paid))}`),
            make('span', '', `Hand ${view.hand}. Blinds ${formatChips(small)} and ${formatChips(big)}, up ${
                left === 1 ? 'next hand' : `in ${left} hands`}.`),
        );
        potEl.hidden = Boolean(view.end);
        outcomeEl.hidden = !view.end;
        // Left alone if it is the same, so it isn't read out again.
        const text = lines.join('\n');
        if (outcomeEl.textContent !== lines.join('')) {
            outcomeEl.replaceChildren(...text.split('\n').map((line) => make('div', '', line)));
        }
    }

    // ----- Betting -----

    // The total being raised to, or null while the raise buttons are closed.
    let raiseTo = null;
    // The button that has to be tapped again to go all in.
    let armed = null;
    let dockKey = '';

    const canBet = () => info.canPlay && !info.view.end;

    function drawDock() {
        const { view, viewer, canPlay, result, mode } = info;
        const options = Rules.optionsFor(view, viewer);
        // Starts again whenever something has happened.
        const key = JSON.stringify([view.hand, view.street, view.paid, viewer, canPlay]);
        if (key !== dockKey) {
            dockKey = key;
            raiseTo = null;
            armed = null;
        }
        const isEnd = Boolean(view.end);
        const isRaising = canBet() && raiseTo !== null;
        const isOut = mode !== 'local' && view.folded[viewer] && !isEnd;
        dockEl.hidden = Boolean(result);
        gameEl.classList.toggle('raising', isRaising);
        nextEl.hidden = !isEnd || (mode !== 'local' && view.chips[viewer] === 0);
        nextEl.disabled = !canPlay;
        nextEl.textContent = canPlay ? 'Next Hand' : 'Waiting...';
        choicesEl.hidden = isEnd || isRaising;
        choicesEl.classList.toggle('off', isOut);
        sizesEl.hidden = !isRaising;
        raisingEl.hidden = !isRaising;

        // Folding is never better than checking.
        foldEl.disabled = !canBet() || options.call === 0;
        stayEl.disabled = !canBet();
        const isCallAllIn = options.call > 0 && options.call === view.chips[viewer];
        stayEl.textContent = armed === 'stay' ? 'Tap Again: All In'
            : options.call === 0 ? 'Check'
                : `Call ${formatChips(options.call)}${isCallAllIn ? ' (All In)' : ''}`;
        raiseEl.disabled = !canBet() || !options.canRaise;
        raiseEl.textContent = view.level ? 'Raise' : 'Bet';
        if (isRaising) {
            drawRaise(options);
        }
    }

    function drawRaise({ least, most }) {
        const { view } = info;
        sliderEl.min = least;
        sliderEl.max = most;
        sliderEl.value = raiseTo;
        sliderEl.disabled = least === most;
        sliderEl.setAttribute('aria-valuetext', formatChips(raiseTo));
        byId('less').disabled = raiseTo <= least;
        byId('greater').disabled = raiseTo >= most;
        byId('size-least').disabled = least === most;
        const isAllIn = raiseTo === most;
        confirmEl.textContent = armed === 'raise' ? 'Tap Again: All In'
            : isAllIn ? `All In ${formatChips(raiseTo)}`
                : `${view.level ? 'Raise to' : 'Bet'} ${formatChips(raiseTo)}`;
        confirmEl.classList.toggle('all-in', isAllIn);
    }

    // Keeps to round amounts, apart from the least and the most allowed.
    function setRaise(amount) {
        const { view, viewer } = info;
        const { least, most } = Rules.optionsFor(view, viewer);
        const { small } = Rules.blindsFor(view.hand);
        const step = small / 2;
        const round = Math.round(amount / step) * step;
        raiseTo = amount >= most || round >= most ? most : Math.max(least, round);
        armed = null;
        drawDock();
    }

    // Going all in takes two taps.
    function mayGoAllIn(which, isAllIn) {
        if (!isAllIn || armed === which) {
            return true;
        }
        armed = which;
        drawDock();
        return false;
    }

    // Raising by part of the pot counts the call first.
    function setPart(part) {
        const { view, viewer } = info;
        const { call } = Rules.optionsFor(view, viewer);
        setRaise(view.level + (sum(view.paid) + call) * part);
    }

    foldEl.addEventListener('click', () => party.play('fold'));
    stayEl.addEventListener('click', () => {
        const { call } = Rules.optionsFor(info.view, info.viewer);
        if (mayGoAllIn('stay', call > 0 && call === info.view.chips[info.viewer])) {
            party.play(call ? 'call' : 'check');
        }
    });
    raiseEl.addEventListener('click', () => {
        setRaise(Rules.optionsFor(info.view, info.viewer).least);
        confirmEl.focus();
    });
    byId('back').addEventListener('click', () => {
        raiseTo = null;
        armed = null;
        drawDock();
        raiseEl.focus();
    });
    sliderEl.addEventListener('input', () => setRaise(Number(sliderEl.value)));
    const stepRaise = (direction) => setRaise(
        raiseTo + direction * Rules.blindsFor(info.view.hand).big);
    byId('less').addEventListener('click', () => stepRaise(-1));
    byId('greater').addEventListener('click', () => stepRaise(1));
    byId('size-least').addEventListener('click', () => setRaise(0));
    byId('size-half').addEventListener('click', () => setPart(0.5));
    byId('size-pot').addEventListener('click', () => setPart(1));
    byId('size-most').addEventListener('click', () => setRaise(Infinity));
    confirmEl.addEventListener('click', () => {
        const { most } = Rules.optionsFor(info.view, info.viewer);
        if (mayGoAllIn('raise', raiseTo === most)) {
            party.play({ raise: raiseTo });
        }
    });
    nextEl.addEventListener('click', () => {
        if (info.mode === 'local') {
            // Everyone is looking at the same screen, so one press is enough.
            for (let seat = 0; seat < info.count; seat++) {
                party.play('next', seat);
            }
        } else {
            party.play('next');
        }
    });

    // ----- Drawing everything -----

    function draw(next) {
        info = next;
        gameEl.classList.toggle('waiting', info.isWaiting);
        if (info.isWaiting) {
            stopSuspense();
            return;
        }
        drawSeats();
        drawShared();
        drawMiddle();
        drawDock();
    }

    function describe({
        view, result, canPlay, viewer, mode, names,
    }) {
        if (result) {
            return undefined;
        }
        if (view.end) {
            return canPlay || mode !== 'online' ? 'Hand over.'
                : `Waiting for ${Party.joinNames(names.filter((_, seat) => Rules.canAct(view, seat)))}`;
        }
        if (canPlay && mode !== 'local') {
            const { call } = Rules.optionsFor(view, viewer);
            return `Your turn. ${call ? `${formatChips(call)} to call.` : 'Check or bet.'}`;
        }
        return mode !== 'local' && !view.gone[viewer] && view.chips[viewer] === 0 && view.folded[viewer]
            ? `You are out of chips. ${names[view.turn]}'s turn` : undefined;
    }

    new ResizeObserver(() => info && !info.isWaiting && drawSeats()).observe(seatsEl.parentElement);

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules',
        message: 'Make the best five cards from your two and the five on the table. There is a '
            + 'round of betting before the first three cards, after them, and after each of the '
            + 'last two. Check, call, raise or fold. A raise must be at least as big as the last '
            + 'one. From the lowest, hands go: high card, pair, two pair, three of a kind, '
            + 'straight, flush, full house, four of a kind, straight flush. If you are all in you '
            + `can only win what you matched from each player. Everyone starts with ${
                formatChips(Rules.START_CHIPS)} chips, the blinds go up every ${
                Rules.HANDS_PER_LEVEL} hands, and the last one with chips wins. These are play `
            + 'chips only and are not worth anything.',
        buttons: [{ label: 'OK' }],
    }));

    // ----- Starting -----

    let wonTimer = 0;

    function hear({ view: before }, { view, viewer, mode }) {
        if (view.hand !== before.hand) {
            Sound.card(4);
            return 0;
        }
        if (before.end) {
            return 0;
        }
        const did = view.did[before.turn];
        if (did?.isAllIn) {
            Sound.chips(5);
            Sound.alert();
        } else if (did?.type === 'bet' || did?.type === 'raise') {
            Sound.chips(4);
        } else if (did?.type === 'call') {
            Sound.chips(2);
        } else if (did?.type === 'check') {
            Sound.pass();
        } else {
            Sound.card();
        }
        const fresh = view.board.length - before.board.length;
        const isSlow = gameEl.classList.contains('suspense');
        const step = isSlow ? SUSPENSE_MS / 1000 : 0.1;
        for (let i = 0; i < fresh; i++) {
            Sound.card(1, 0.3 + i * step);
        }
        if (!view.end) {
            return 0;
        }
        // Nobody should hear who won before the last card is up.
        const wait = isSlow ? fresh * step : 0.4;
        const isMine = mode === 'local' || view.end.won[viewer] > 0;
        clearTimeout(wonTimer);
        wonTimer = setTimeout(() => {
            if (isMine) {
                Sound.chips(7);
            } else if (!view.folded[viewer]) {
                Sound.lost();
            }
        }, wait * 1000);
        return wait + 0.5;
    }

    const party = Party.createGame({
        name: 'poker',
        hear,
        // Looking at the end of a hand isn't a turn.
        isTurn: ({ view, canPlay }) => canPlay && !view.end,
        rules: Rules,
        draw,
        describe,
        chooseMove,
        isValidState,
        // Long enough to follow the betting. The next hand doesn't wait for computers,
        // unless there is nobody else to press the button.
        get delay() {
            return info?.view.end && info.view.chips[info.viewer] > 0 ? 100 : 1000;
        },
        // Everyone can look at the end of a hand.
        hasSecrets: ({ view }) => !view.end,
        // Nothing is lost if nobody has bet yet, or this player is out.
        isLong: ({ view, mode, viewer }) => (view.hand > 1
            || view.did.some((did) => did && did.type !== 'blind'))
            && (mode === 'local' || view.chips[viewer] > 0
                || !(view.folded[viewer] || view.end)),
        score: ({ view }, seat) => formatChips(view.chips[seat]),
    });
})();
