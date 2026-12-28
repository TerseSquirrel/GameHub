(() => {
    'use strict';

    const Rules = globalThis.CrazyEightsRules;

    const SUITS = ['♠', '♥', '♣', '♦'];
    const SUIT_NAMES = ['Spades', 'Hearts', 'Clubs', 'Diamonds'];
    const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const RANK_NAMES = {
        A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King',
    };
    // Stops phones from drawing the suits as emoji.
    const AS_TEXT = '︎';

    const byId = (id) => document.getElementById(id);
    const gameEl = byId('game');
    const seatsEl = byId('seats');
    const mineEl = byId('mine');
    const stockEl = byId('stock');
    const pileEl = byId('pile');
    const suitEl = byId('suit');
    const handEl = byId('hand');
    const chooserEl = byId('chooser');
    const summaryEl = byId('summary');
    const actEl = byId('act');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

    // ----- Computer player -----

    // How often the easy computer plays any card it can, even an eight.
    const EASY_CARELESS = 0.6;
    // An opponent with this few cards may be about to go out.
    const FEW_CARDS = 2;
    // How much a card of a suit with plenty more in the hand is worth, in points.
    const SUIT_WEIGHT = 3;

    // It works only from its own view.
    function chooseMove(view, seat, level) {
        if (view.end) {
            return 'next';
        }
        const hand = view.hands[seat];
        const options = hand.filter((card) => Rules.canPlay(view, card));
        if (!options.length) {
            return Rules.viewCanDraw(view, seat) ? 'draw' : 'pass';
        }
        const card = level === 'easy' ? pickEasy(options) : pickHard(view, seat, options);
        return Rules.isEight(card) ? { card, suit: bestSuit(hand, card, level) } : { card };
    }

    function pickEasy(options) {
        const plain = options.filter((card) => !Rules.isEight(card));
        return pickOne(plain.length && Math.random() >= EASY_CARELESS ? plain : options);
    }

    function pickHard(view, seat, options) {
        const hand = view.hands[seat];
        const isRushed = view.sizes.some((size, other) => (
            other !== seat && !view.out[other] && size <= FEW_CARDS));
        const worth = (card) => {
            if (Rules.isEight(card)) {
                // An eight always goes, so keep it for last unless someone else
                // is about to go out and leave it in the hand.
                return isRushed && hand.length > FEW_CARDS ? 100 : -100;
            }
            const alike = hand.filter((other) => !Rules.isEight(other)
                && Rules.suitOf(other) === Rules.suitOf(card)).length;
            return alike * SUIT_WEIGHT + Rules.pointsOf(card) * (isRushed ? 2 : 0.5);
        };
        return options.reduce((best, card) => (worth(card) > worth(best) ? card : best));
    }

    function bestSuit(hand, played, level) {
        if (level === 'easy') {
            return Rules.suitOf(pickOne(hand));
        }
        const counts = [0, 0, 0, 0];
        hand.filter((card) => card !== played && !Rules.isEight(card)).forEach((card) => {
            counts[Rules.suitOf(card)]++;
        });
        return counts.indexOf(Math.max(...counts));
    }

    // ----- Saved games -----

    const isCount = (value) => Number.isInteger(value) && value >= 0;
    const isListOf = (list, length, check) => Array.isArray(list) && list.length === length
        && list.every(check);
    const isFlag = (value) => typeof value === 'boolean';
    const isCard = (value) => isCount(value) && value < 104;
    const isDid = (did) => did === null || (isCount(did.drew) && isFlag(did.passed)
        && (did.card === null || (isCard(did.card) && isCount(did.suit) && did.suit < 4)));

    function isValidState(state, count) {
        const cards = [...state.hands.flat(), ...state.stock, ...state.discard];
        const total = count > 4 ? 104 : 52;
        const { end } = state;
        return state.count === count && isCount(state.starter) && state.starter < count
            && isCount(state.turn) && state.turn < count && isCount(state.round) && state.round > 0
            && isListOf(state.scores, count, isCount)
            && isListOf(state.out, count, isFlag) && isListOf(state.ready, count, isFlag)
            && isListOf(state.did, count, isDid) && isListOf(state.hands, count, Array.isArray)
            && state.discard.length > 0 && isListOf(cards, total, (card) => isCard(card) && card < total)
            && new Set(cards).size === total
            && isCount(state.suit) && state.suit < 4 && isCount(state.drawn) && isCount(state.passes)
            && (end === null || (isCount(end.points) && isFlag(end.isBlocked)
                && (end.winner === null || (isCount(end.winner) && end.winner < count))))
            && (end !== null || state.hands.every((hand, seat) => state.out[seat] || hand.length));
    }

    // ----- Drawing cards -----

    function make(tag, className, text = '') {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = text;
        return el;
    }

    const isRed = (suit) => suit % 2 === 1;
    const suitText = (suit) => SUITS[suit] + AS_TEXT;
    const rankText = (card) => RANKS[Rules.rankOf(card) - 1];
    const shortName = (card) => rankText(card) + suitText(Rules.suitOf(card));
    const fullName = (card) => `${RANK_NAMES[rankText(card)] || rankText(card)} of ${
        SUIT_NAMES[Rules.suitOf(card)]}`;

    function makeCard(tag, card) {
        const el = make(tag, 'card');
        if (card === null) {
            el.classList.add('down');
            return el;
        }
        el.classList.toggle('red', isRed(Rules.suitOf(card)));
        const corner = make('span', 'corner', shortName(card));
        const pip = make('span', 'pip', suitText(Rules.suitOf(card)));
        corner.setAttribute('aria-hidden', 'true');
        pip.setAttribute('aria-hidden', 'true');
        el.append(corner, pip);
        return el;
    }

    // ----- Drawing the table -----

    let info = null;
    // The eight waiting for a suit to be named.
    let pendingEight = null;

    function describeDid(did) {
        if (!did) {
            return '';
        }
        const played = did.card === null ? ''
            : `${shortName(did.card)}${Rules.isEight(did.card) ? ` for ${suitText(did.suit)}` : ''}`;
        const drew = did.drew ? `Drew ${did.drew}` : '';
        const ending = did.passed ? (drew ? 'passed' : 'Passed') : played;
        return [drew, ending].filter(Boolean).join(', ');
    }

    function fillSeat(el, seat) {
        const { view, names, result } = info;
        el.classList.toggle('next', !result && Rules.canAct(view, seat));
        el.classList.toggle('out', view.out[seat]);
        const name = make('div', 'seat-name', names[seat]);
        name.title = names[seat];
        el.replaceChildren(
            name,
            make('div', 'seat-cards', view.out[seat] ? 'Left'
                : `${plural(view.sizes[seat], 'card')}, ${view.scores[seat]} pts`),
            make('div', 'seat-did', describeDid(view.did[seat])),
        );
    }

    // Everyone else, starting with whoever is next after this player.
    function drawSeats() {
        const { count, viewer } = info;
        const others = Array.from({ length: count - 1 }, (_, i) => (viewer + 1 + i) % count);
        const isWide = seatsEl.clientWidth > 600;
        seatsEl.style.setProperty('--across', isWide || others.length < 4 ? others.length : 3);
        seatsEl.replaceChildren(...others.map((seat) => {
            const el = make('div', 'seat');
            fillSeat(el, seat);
            return el;
        }));
        fillSeat(mineEl, viewer);
    }

    function drawMiddle() {
        const { view, canPlay, viewer } = info;
        const top = view.discard[0];
        const stock = make('span', 'stock-count', view.stock);
        stockEl.replaceChildren(makeCard('span', null), stock);
        stockEl.disabled = !canPlay || Boolean(view.end) || !Rules.viewCanDraw(view, viewer);
        stockEl.setAttribute('aria-label', `Draw a card. ${plural(view.stock, 'card')} left.`);
        pileEl.replaceChildren(makeCard('span', top));
        pileEl.setAttribute('aria-label', `Top card: ${fullName(top)}`);
        const mark = make('div', `suit-mark${isRed(view.suit) ? ' red' : ''}`, suitText(view.suit));
        suitEl.replaceChildren(make('div', 'suit-label', 'Match'), mark, SUIT_NAMES[view.suit]);
    }

    // By suit, with the eights at the end.
    const sortKey = (card) => (Rules.isEight(card) ? 1000 : 0) + (card % 52) * 2 + Math.floor(card / 52);

    const cardEls = new Map();
    let shownHand = '';

    function drawHand() {
        const { view, viewer, canPlay } = info;
        const hand = [...(view.end ? [] : view.hands[viewer])].sort((a, b) => sortKey(a) - sortKey(b));
        const isMyTurn = canPlay && !view.end;
        // Points out a card that was just drawn, but not a whole new hand.
        const before = shownHand.split(',');
        const added = hand.filter((card) => !before.includes(String(card)));
        for (const [card, el] of cardEls) {
            if (!hand.includes(card)) {
                el.remove();
                cardEls.delete(card);
            }
        }
        hand.forEach((card, i) => {
            if (!cardEls.has(card)) {
                const el = makeCard('button', card);
                el.type = 'button';
                el.addEventListener('click', () => tapCard(card));
                cardEls.set(card, el);
            }
            const el = cardEls.get(card);
            const isPlayable = Rules.canPlay(view, card);
            el.classList.toggle('covered', isMyTurn && !isPlayable);
            if (hand.join() !== shownHand) {
                el.classList.toggle('fresh', added.length === 1 && added[0] === card);
            }
            el.setAttribute('aria-label',
                `${fullName(card)}${isMyTurn && !isPlayable ? ', can\'t be played' : ''}`);
            // Keeps the tab order and overlaps the same as the hand.
            if (handEl.children[i] !== el) {
                handEl.insertBefore(el, handEl.children[i] || null);
            }
        });
        shownHand = hand.join();
        layOutHand(hand, isMyTurn);
    }

    const CARD_RATIO = 1.4;
    const GAP = 4;
    // How far playable cards stand up from the rest.
    const LIFT = 7;
    // The least of each overlapped card to leave showing.
    const LEAST_STEP = 33;

    // Uses more rows as the hand grows, so that every card can still be tapped.
    function layOutHand(hand, isMyTurn) {
        const { clientWidth, clientHeight } = handEl;
        const height = clientHeight - LIFT;
        if (!hand.length || height <= 0) {
            return;
        }
        const w = Math.min(clientWidth * 0.17, height / CARD_RATIO, 84);
        const perRowAt = (step) => Math.floor((clientWidth - w) / step) + 1;
        const rows = Math.ceil(hand.length / perRowAt(LEAST_STEP));
        const perRow = Math.ceil(hand.length / rows);
        // Rows have to show at least the corners of the cards.
        const size = rows > 1 ? Math.min(w, height / (CARD_RATIO + (rows - 1) * 0.62)) : w;
        const across = perRow > 1 ? Math.min(size + GAP, (clientWidth - size) / (perRow - 1)) : 0;
        const down = rows > 1
            ? Math.min(size * CARD_RATIO + GAP, (height - size * CARD_RATIO) / (rows - 1)) : 0;
        const used = down * (rows - 1) + size * CARD_RATIO;
        handEl.style.setProperty('--w', `${size}px`);
        hand.forEach((card, i) => {
            const row = Math.floor(i / perRow);
            const inRow = Math.min(perRow, hand.length - row * perRow);
            const left = (clientWidth - size - across * (inRow - 1)) / 2 + across * (i % perRow);
            const isUp = isMyTurn && Rules.canPlay(info.view, card);
            const top = (height - used) / 2 + LIFT + down * row - (isUp ? LIFT : 0);
            cardEls.get(card).style.transform = `translate(${left}px, ${top}px)`;
        });
    }

    function drawSummary() {
        const { view, names, result } = info;
        const { end } = view;
        summaryEl.hidden = !end;
        if (!end) {
            return;
        }
        const who = end.winner === null ? '' : names[end.winner];
        const isMe = who === 'You';
        const gains = `${isMe ? 'score' : 'scores'} ${plural(end.points, 'point')}.`;
        const title = !end.isBlocked ? `${who} ${isMe ? 'go' : 'goes'} out and ${gains}`
            : `Nobody can play. ${who ? `${who} ${isMe ? 'have' : 'has'} the lowest hand and ${gains}`
                : 'The lowest hands tie, so nobody scores.'}`;
        const rows = names.map((name, seat) => {
            const row = make('div', 'summary-row');
            row.classList.toggle('winner', result ? result.winners.includes(seat) : seat === end.winner);
            const cards = make('div', 'summary-cards');
            const hand = [...view.hands[seat]].sort((a, b) => sortKey(a) - sortKey(b));
            cards.append(...hand.map((card) => make('span',
                `mini-card${isRed(Rules.suitOf(card)) ? ' red' : ''}`, shortName(card))));
            row.append(
                make('span', 'summary-name', name),
                make('span', '', view.out[seat] ? 'left' : `${Rules.countPoints(hand)} in hand`),
                make('strong', '', `${view.scores[seat]} pts`),
            );
            if (hand.length) {
                row.append(cards);
            }
            return row;
        });
        summaryEl.replaceChildren(make('p', 'summary-title', title), ...rows);
    }

    function drawChooser() {
        const isOpen = pendingEight !== null && info.canPlay && !info.view.end
            && info.view.hands[info.viewer].includes(pendingEight);
        if (!isOpen) {
            pendingEight = null;
        }
        const wasOpen = !chooserEl.hidden;
        chooserEl.hidden = !isOpen;
        if (!isOpen || wasOpen) {
            return;
        }
        const hand = info.view.hands[info.viewer].filter((card) => !Rules.isEight(card));
        const suits = make('div', 'chooser-suits');
        suits.append(...SUITS.map((_, suit) => {
            const button = make('button', isRed(suit) ? 'red' : '');
            button.type = 'button';
            const held = hand.filter((card) => Rules.suitOf(card) === suit).length;
            button.append(make('span', '', suitText(suit)), ` ${SUIT_NAMES[suit]} (${held})`);
            button.setAttribute('aria-label', `${SUIT_NAMES[suit]}, you hold ${held}`);
            button.addEventListener('click', () => {
                const card = pendingEight;
                pendingEight = null;
                party.play({ card, suit });
            });
            return button;
        }));
        const cancel = make('button', 'chooser-cancel', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', closeChooser);
        chooserEl.replaceChildren('Name a suit', suits, cancel);
        suits.firstChild.focus();
    }

    function drawAct() {
        const { view, viewer, canPlay, result } = info;
        const draws = Rules.MOST_DRAWS - view.drawn;
        const canDraw = canPlay && !view.end && Rules.viewCanDraw(view, viewer);
        const mustPass = canPlay && !view.end && !canDraw && !Rules.hasPlay(view, viewer);
        actEl.textContent = view.end && !result ? (canPlay ? 'Next Round' : 'Waiting...')
            : mustPass ? 'Pass' : canDraw ? `Draw a Card (${draws} left)` : 'Draw a Card';
        actEl.style.visibility = result ? 'hidden' : '';
        actEl.disabled = !(canPlay && (view.end || canDraw || mustPass));
    }

    function draw(next) {
        info = next;
        gameEl.classList.toggle('waiting', info.isWaiting);
        if (info.isWaiting) {
            return;
        }
        drawSeats();
        drawMiddle();
        drawHand();
        drawSummary();
        drawChooser();
        drawAct();
    }

    function describe({
        view, result, canPlay, viewer, mode, names,
    }) {
        if (view.end && !result) {
            return canPlay || mode !== 'online' ? 'Round over.'
                : `Waiting for ${Party.joinNames(names.filter((_, seat) => Rules.canAct(view, seat)))}`;
        }
        if (result || !canPlay) {
            return undefined;
        }
        // This shows while a shared device is passed, so it can't give anything away.
        return mode === 'local' ? undefined : Rules.hasPlay(view, viewer) ? 'Your turn. Play a card.'
            : Rules.viewCanDraw(view, viewer) ? 'You can\'t play. Draw a card.'
                : 'You can\'t play or draw. Pass.';
    }

    // ----- Input -----

    function tapCard(card) {
        if (!info.canPlay || info.view.end) {
            return;
        }
        if (!Rules.canPlay(info.view, card)) {
            const el = cardEls.get(card);
            el.classList.remove('shake');
            // Starts the animation again if it is still going.
            void el.offsetWidth;
            el.classList.add('shake');
        } else if (Rules.isEight(card) && info.view.hands[info.viewer].length > 1) {
            pendingEight = card;
            party.redraw();
        } else {
            party.play(Rules.isEight(card) ? { card, suit: Rules.suitOf(card) } : { card });
        }
    }

    function closeChooser() {
        const el = cardEls.get(pendingEight);
        pendingEight = null;
        party.redraw();
        el?.focus();
    }

    function act() {
        const { view, viewer, canPlay, mode, count } = info;
        if (!canPlay) {
            return;
        }
        if (!view.end) {
            party.play(Rules.viewCanDraw(view, viewer) ? 'draw' : 'pass');
        } else if (mode === 'local') {
            // Everyone is looking at the same screen, so one press is enough.
            for (let seat = 0; seat < count; seat++) {
                party.play('next', seat);
            }
        } else {
            party.play('next');
        }
    }

    actEl.addEventListener('click', act);
    stockEl.addEventListener('click', () => party.play('draw'));
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && pendingEight !== null) {
            closeChooser();
        }
    });
    new ResizeObserver(() => info && party.redraw()).observe(handEl);

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules',
        message: 'Play a card that matches the suit or rank of the top card. An eight can go on '
            + 'anything, and you name the suit to play next. If you can\'t play, draw up to '
            + 'three cards until you can, then pass. Two players start with seven cards, more '
            + 'start with five, and five or six players use two decks. The first to run out of '
            + 'cards scores what the others hold: 50 for an eight, 10 for a face card, 1 for an '
            + 'ace, and the number on the rest. If nobody can go, the lowest hand scores the '
            + 'difference. The first to 100 points wins.',
        buttons: [{ label: 'OK' }],
    }));

    // ----- Starting -----

    function hear({ view: before }, { view, viewer, mode }) {
        if (view.round !== before.round) {
            Sound.card(5);
            return;
        }
        if (view.end) {
            if (!before.end) {
                Sound.card();
                const isMine = mode === 'local' || view.end.winner === viewer;
                (isMine ? Sound.good : Sound.lost)();
            }
            return;
        }
        const last = view.did[before.turn];
        if (last?.passed) {
            Sound.pass();
            return;
        }
        Sound.card();
        // Someone is about to go out, or has changed the suit.
        const isNearlyOut = view.sizes.some((size, seat) => size === 1 && before.sizes[seat] !== 1);
        if (isNearlyOut || (last?.card !== null && last?.card !== undefined && Rules.isEight(last.card))) {
            Sound.alert();
        }
    }

    const party = Party.createGame({
        name: 'crazy-eights',
        hear,
        // Looking at the end of a round isn't a turn.
        isTurn: ({ view, canPlay }) => canPlay && !view.end,
        rules: Rules,
        draw,
        describe,
        chooseMove,
        isValidState,
        // Nobody has to wait for the computers to look at the end of a round.
        get delay() {
            return info?.view.end ? 100 : 800;
        },
        // Everyone can look at the end of a round.
        hasSecrets: ({ view }) => !view.end,
        // Nothing is lost if nobody has moved yet.
        isLong: ({ view }) => view.round > 1 || view.did.some(Boolean),
        score: ({ view }, seat) => view.scores[seat],
    });
})();
