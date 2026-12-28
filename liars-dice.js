(() => {
    'use strict';

    const Rules = globalThis.LiarsDiceRules;
    const { LOWEST_FACE, HIGHEST_FACE } = Rules;

    const FACE_NAMES = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
    const FACE_PLURALS = FACE_NAMES.map((name, face) => `${name}${face === 6 ? 'es' : 's'}`);
    const FACES = Array.from({ length: HIGHEST_FACE - LOWEST_FACE + 1 }, (_, i) => LOWEST_FACE + i);

    const byId = (id) => document.getElementById(id);
    const gameEl = byId('game');
    const seatsEl = byId('seats');
    const middleEl = byId('middle');
    const mineEl = byId('mine');
    const pickerEl = byId('picker');
    const amountEl = byId('amount');
    const fewerEl = byId('fewer');
    const moreEl = byId('more');
    const facesEl = byId('faces');
    const callEl = byId('call');
    const bidEl = byId('bid');
    const nextEl = byId('next');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // ----- Computer player -----

    // The chance that a hidden die matches a face, being it or a wild one.
    const MATCH = 1 / 3;
    // Someone who bids on a face tends to have some of it.
    const MATCH_IF_BID = 0.43;
    // How often a bid that is too high gets away with it, as a guess.
    const UNCALLED = 0.4;
    // How far the easy computer's guesses can be out, in dice.
    const EASY_ERROR = 1.8;
    // How long computers show the dice for once this player is out.
    const LOOK_MS = 2500;

    // It works only from its own view.
    function chooseMove(view, seat, level) {
        if (view.reveal) {
            // Only the first one waits.
            const mustWait = view.left[0] === 0 && !view.ready.some(Boolean);
            return mustWait ? new Promise((resolve) => {
                setTimeout(() => resolve('next'), LOOK_MS);
            }) : 'next';
        }
        return level === 'easy' ? chooseEasy(view, seat) : chooseHard(view, seat);
    }

    // The lowest bid on each face, and one more, if there are enough dice.
    const bidsOf = (view) => FACES.flatMap((face) => {
        const least = Rules.leastBid(view, face);
        return [{ count: least, face }, { count: least + 1, face }];
    }).filter((bid) => Rules.isBid(view, bid));

    const countMine = (view, seat, face) => view.dice[seat]
        .filter((die) => Rules.matches(die, face)).length;

    function chooseEasy(view, seat) {
        const hidden = Rules.totalDice(view) - view.left[seat];
        const guess = (face) => countMine(view, seat, face) + hidden * MATCH
            + (Math.random() * 2 - 1) * EASY_ERROR;
        const last = view.bids.at(-1);
        const bids = bidsOf(view);
        if (!bids.length || (last && last.count > guess(last.face) + 0.5)) {
            return 'call';
        }
        const safe = bids.filter(({ count, face }) => count <= guess(face) + 0.5);
        return pickOne(safe.length ? safe : bids.slice(0, 3));
    }

    // The chance that at least this many of these dice match, given the chance for each.
    function chanceOf(needed, chances) {
        let spread = [1];
        for (const chance of chances) {
            const next = Array(spread.length + 1).fill(0);
            spread.forEach((value, i) => {
                next[i] += value * (1 - chance);
                next[i + 1] += value * chance;
            });
            spread = next;
        }
        return spread.slice(Math.max(0, needed)).reduce((sum, value) => sum + value, 0);
    }

    function chanceTrue(view, seat, { count, face }) {
        const hidden = view.left.flatMap((left, other) => {
            const hasBid = view.bids.some((bid) => bid.seat === other && bid.face === face);
            return other === seat ? [] : Array(left).fill(hasBid ? MATCH_IF_BID : MATCH);
        });
        return chanceOf(count - countMine(view, seat, face), hidden);
    }

    function chooseHard(view, seat) {
        const last = view.bids.at(-1);
        const best = { move: 'call', worth: last ? 1 - chanceTrue(view, seat, last) : -1 };
        const total = Rules.totalDice(view);
        // The first bid can be anything, so think about higher ones too.
        const bids = last ? bidsOf(view) : FACES.flatMap((face) => Array.from(
            { length: Math.ceil(total / 2) }, (_, i) => ({ count: i + 1, face })));
        for (const bid of bids) {
            const chance = chanceTrue(view, seat, bid);
            // A bid that is safe but low only helps the next player.
            const push = last ? 0 : (bid.count / total) * 0.6;
            const worth = chance + (1 - chance) * UNCALLED + push + Math.random() * 0.06;
            if (worth > best.worth) {
                Object.assign(best, { move: bid, worth });
            }
        }
        return best.move;
    }

    // ----- Saved games -----

    const isCount = (value) => Number.isInteger(value) && value >= 0;
    const isFlag = (value) => typeof value === 'boolean';
    const isListOf = (list, length, check) => Array.isArray(list) && list.length === length
        && list.every(check);

    function isValidState(state, count) {
        const isSeat = (value) => isCount(value) && value < count;
        const isDie = (value) => isCount(value) && value >= 1 && value <= 6;
        const isBid = (bid) => isSeat(bid.seat) && isCount(bid.count)
            && isDie(bid.face) && bid.face >= LOWEST_FACE;
        const { reveal, left, dice } = state;
        return state.count === count && isSeat(state.starter) && isSeat(state.turn)
            && isCount(state.round) && isListOf(left, count, (value) => isCount(value) && value <= Rules.DICE)
            && isListOf(state.out, count, isFlag) && isListOf(state.ready, count, isFlag)
            && (state.leaver === null || isSeat(state.leaver))
            && isListOf(dice, count, (own, seat) => Array.isArray(own) && own.every(isDie)
                && (state.out[seat] || own.length === left[seat] + (reveal?.loser === seat ? 1 : 0)))
            && Array.isArray(state.bids) && state.bids.every(isBid)
            && (reveal === null || (isBid({ ...reveal, seat: reveal.bidder }) && isSeat(reveal.caller)
                && isSeat(reveal.loser) && isCount(reveal.actual) && state.bids.length > 0))
            && (reveal !== null || left[state.turn] > 0 || Rules.result(state) !== null);
    }

    // ----- Drawing dice -----

    function make(tag, className, text = '') {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = text;
        return el;
    }

    // Where the pips go for each face, on a grid of three by three.
    const PIPS = ['', '4', '08', '048', '0268', '02468', '023568'];

    // A die, or a blank one if the face is null.
    function makeDie(face, className = '') {
        const el = make('span', `die ${face === null ? 'unknown' : ''} ${className}`);
        const pips = [...PIPS[face ?? 0]].map((spot) => (
            `<circle cx="${22 + (spot % 3) * 28}" cy="${22 + Math.floor(spot / 3) * 28}" r="10"/>`));
        el.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">${pips.join('')}</svg>`;
        return el;
    }

    // Such as '4 threes'.
    const nameDice = (count, face) => `${count || 'no'} ${
        (count === 1 ? FACE_NAMES : FACE_PLURALS)[face]}`;

    function makeBid({ count, face }, className) {
        const el = make('div', className);
        el.append(make('span', '', `${count} × `), makeDie(face));
        el.setAttribute('role', 'img');
        el.setAttribute('aria-label', nameDice(count, face));
        return el;
    }

    // ----- Drawing the table -----

    let info = null;
    // The bid being made up.
    let pick = null;
    let pickKey = '';

    function fillSeat(el, seat) {
        const { view, names, result } = info;
        const { reveal } = view;
        const dice = view.dice[seat];
        const isOut = !view.left[seat] && !(reveal?.loser === seat);
        el.classList.toggle('next', !result && !reveal && Rules.canAct(view, seat));
        el.classList.toggle('out', isOut);
        el.classList.toggle('loser', reveal?.loser === seat);
        const name = make('div', 'seat-name', names[seat]);
        name.title = names[seat];
        const row = make('div', 'seat-dice');
        const shown = dice ? [...dice].sort((a, b) => a - b) : Array(view.left[seat]).fill(null);
        row.append(...shown.map((die) => makeDie(die,
            !reveal ? '' : Rules.matches(die, reveal.face) ? 'match' : 'other')));
        row.setAttribute('role', 'img');
        row.setAttribute('aria-label', dice ? `Dice: ${shown.join(', ') || 'none'}`
            : `${view.left[seat]} hidden dice`);
        const did = make('div', 'seat-did');
        const bid = view.bids.findLast((made) => made.seat === seat);
        if (reveal) {
            did.textContent = reveal.loser === seat
                ? (view.left[seat] ? 'Loses a die' : 'Out of dice')
                : reveal.caller === seat ? 'Called' : '';
        } else if (isOut) {
            did.textContent = view.out[seat] ? 'Left' : 'Out of dice';
        } else if (bid) {
            did.append('Bid ', makeBid(bid, 'small-bid'));
        }
        el.replaceChildren(name, row, did);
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

    // 'You bid' or 'Ann bids'.
    const says = (seat, verb) => `${info.names[seat]} ${
        info.names[seat] === 'You' ? verb : `${verb}s`}`;

    function describeReveal({
        bidder, caller, count, face, actual, loser,
    }) {
        const { view } = info;
        const wild = view.dice.flat().filter((die) => die === Rules.WILD).length;
        const isRight = actual >= count;
        return [
            `${says(caller, 'call')}. ${info.names[bidder]} bid ${nameDice(count, face)}.`,
            `${actual === 1 ? 'There is' : 'There are'} ${nameDice(actual, face)}${
                wild ? `, counting ${wild} wild` : ''}.`,
            `The bid is ${isRight ? 'right' : 'too high'}, so ${
                info.names[loser] === 'You' ? 'you lose' : `${info.names[loser]} loses`} a die.`,
        ];
    }

    function drawMiddle() {
        const { view } = info;
        const total = Rules.totalDice(view);
        const last = view.bids.at(-1);
        // Left alone if it is the same, so it isn't read out again.
        const key = JSON.stringify([view.round, view.bids.length, view.reveal, info.names, info.viewer]);
        if (middleEl.dataset.key === key) {
            return;
        }
        middleEl.dataset.key = key;
        if (view.reveal) {
            const [called, counted, outcome] = describeReveal(view.reveal);
            middleEl.replaceChildren(make('div', '', called), make('div', 'counted', counted),
                make('div', '', outcome));
        } else if (last) {
            middleEl.replaceChildren(make('div', 'bidder', says(last.seat, 'bid')),
                makeBid(last, 'big-bid'), make('div', '', `${total} dice in play`));
        } else {
            middleEl.replaceChildren(make('div', 'counted', 'No bids yet'),
                make('div', '', view.leaver === null ? `${total} dice in play`
                    : `${info.names[view.leaver]} left. Everyone rolled again.`));
        }
    }

    // ----- Making a bid -----

    const faceEls = FACES.map((face) => {
        const el = make('button', 'face');
        el.type = 'button';
        el.append(makeDie(face));
        el.setAttribute('aria-label', FACE_PLURALS[face]);
        el.addEventListener('click', () => {
            pick = { face, count: Math.max(pick.count, Rules.leastBid(info.view, face)) };
            drawDock();
        });
        facesEl.append(el);
        return el;
    });

    // Starts from the lowest bid that says more than the last one.
    function resetPick() {
        const { view, viewer } = info;
        const key = `${view.round} ${view.bids.length} ${viewer}`;
        if (key === pickKey && pick) {
            return;
        }
        pickKey = key;
        const options = FACES.map((face) => ({ count: Rules.leastBid(view, face), face }));
        const last = view.bids.at(-1);
        pick = (last && options.find((bid) => bid.face === last.face && Rules.isBid(view, bid)))
            || options.find((bid) => Rules.isBid(view, bid)) || options[0];
    }

    function drawDock() {
        const { view, canPlay, result, viewer, mode } = info;
        const canBid = canPlay && !view.reveal;
        const total = Rules.totalDice(view);
        resetPick();
        const isShowing = Boolean(view.reveal);
        byId('dock').hidden = Boolean(result);
        pickerEl.hidden = isShowing || Boolean(result);
        callEl.hidden = pickerEl.hidden;
        bidEl.hidden = pickerEl.hidden;
        nextEl.hidden = !isShowing || Boolean(result) || (mode !== 'local' && !view.left[viewer]);
        nextEl.disabled = !canPlay;
        nextEl.textContent = canPlay ? 'Next Round' : 'Waiting...';
        amountEl.textContent = pick.count;
        fewerEl.disabled = !canBid || pick.count <= Rules.leastBid(view, pick.face);
        moreEl.disabled = !canBid || pick.count >= total;
        faceEls.forEach((el, i) => {
            el.disabled = !canBid || Rules.leastBid(view, FACES[i]) > total;
            el.setAttribute('aria-pressed', String(FACES[i] === pick.face));
        });
        bidEl.disabled = !canBid || !Rules.isBid(view, pick);
        bidEl.textContent = `Bid ${nameDice(pick.count, pick.face)}`;
        callEl.disabled = !canBid || !view.bids.length;
    }

    function draw(next) {
        info = next;
        gameEl.classList.toggle('waiting', info.isWaiting);
        if (info.isWaiting) {
            return;
        }
        drawSeats();
        drawMiddle();
        drawDock();
    }

    function describe({
        view, result, canPlay, viewer, mode, names,
    }) {
        if (result) {
            return undefined;
        }
        if (view.reveal) {
            return canPlay || mode !== 'online' ? 'All the dice are shown.'
                : `Waiting for ${Party.joinNames(names.filter((_, seat) => Rules.canAct(view, seat)))}`;
        }
        if (!canPlay || mode === 'local') {
            return mode !== 'local' && !view.left[viewer] && !view.out[viewer]
                ? 'You are out of dice.' : undefined;
        }
        return view.bids.length ? 'Your turn. Bid higher or call.' : 'Your turn. Make the first bid.';
    }

    // ----- Input -----

    function step(change) {
        pick = { ...pick, count: pick.count + change };
        drawDock();
    }

    fewerEl.addEventListener('click', () => step(-1));
    moreEl.addEventListener('click', () => step(1));
    callEl.addEventListener('click', () => party.play('call'));
    bidEl.addEventListener('click', () => party.play({ ...pick }));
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
    new ResizeObserver(() => info && !info.isWaiting && drawSeats()).observe(seatsEl.parentElement);

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules',
        message: 'Everyone has five dice that only they can see. Bid how many dice of one face you '
            + 'think there are among all the players. Each bid must be higher: more dice of any '
            + 'face, or the same number of a higher face. Ones are wild. They count as every '
            + 'face, and nobody can bid on them. If you don\'t believe the last bid, call it. If '
            + 'there are enough dice the caller loses a die, and if not the bidder does. Whoever '
            + 'loses the die starts the next round. The last player with dice wins.',
        buttons: [{ label: 'OK' }],
    }));

    // ----- Starting -----

    function hear({ view: before }, { view, viewer, mode }) {
        if (view.round !== before.round) {
            Sound.dice();
        } else if (view.reveal && !before.reveal) {
            // Someone called.
            Sound.alert();
            const isMine = mode !== 'local' && view.reveal.loser === viewer;
            (isMine ? Sound.lost : Sound.capture)();
        } else if (view.bids.length > before.bids.length) {
            Sound.chips(2);
        }
    }

    const party = Party.createGame({
        name: 'liars-dice',
        hear,
        // Looking at the dice after a call isn't a turn.
        isTurn: ({ view, canPlay }) => canPlay && !view.reveal,
        rules: Rules,
        draw,
        describe,
        chooseMove,
        isValidState,
        // Long enough to follow the bids, but nobody has to wait for the next round.
        get delay() {
            return info?.view.reveal ? 100 : 1100;
        },
        // Everyone can look once someone calls.
        hasSecrets: ({ view }) => !view.reveal,
        // Nothing is lost if nobody has bid yet, or this player is out.
        isLong: ({ view, mode }) => (view.round > 1 || view.bids.length > 0)
            && (mode === 'local' || view.left[0] > 0 || mode === 'online'),
        score: ({ view }, seat) => view.left[seat],
    });
})();
