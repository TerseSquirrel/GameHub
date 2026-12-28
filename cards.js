// The table, dragging, undo and saving shared by the card games.
//
// Cards are numbers. 0 to 51 are one deck, 52 to 103 the same cards in a second
// deck, and so on. A pile is { cards, hidden }, where the first `hidden` cards
// are face down and the last card is on top.
const Cards = (() => {
    'use strict';

    // Black and red suits alternate.
    const SUITS = ['♠', '♥', '♣', '♦'];
    const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    // Stops phones from drawing the suits as emoji.
    const AS_TEXT = '︎';

    const DRAG_START = 6;
    const MOVE_MS = 200;
    const FINISH_STEP_MS = 90;
    const POPUP_DELAY_MS = 600;
    const CARD_RATIO = 1.4;
    const MAX_CARD_WIDTH = 105;

    const suitOf = (card) => Math.floor((card % 52) / 13);
    const rankOf = (card) => (card % 13) + 1;
    const isRed = (card) => suitOf(card) % 2 === 1;

    // True if a card can go on another in a column: one lower, other color.
    const stacksOn = (card, onto) => (
        rankOf(card) === rankOf(onto) - 1 && isRed(card) !== isRed(onto)
    );

    // True if a card is the next one for a foundation, which starts at the ace.
    function isNextHome(card, pile) {
        const top = pile.cards.at(-1);
        return top === undefined
            ? rankOf(card) === 1
            : suitOf(card) === suitOf(top) && rankOf(card) === rankOf(top) + 1;
    }

    const oneDeck = () => Array.from({ length: 52 }, (_, i) => i);

    function shuffle(cards) {
        const deck = [...cards];
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        return deck;
    }

    // Moves the cards from index up to another pile.
    function moveCards(piles, from, index, to) {
        const source = piles[from];
        piles[to].cards.push(...source.cards.splice(index));
        // Turn over the card that was underneath.
        if (source.hidden > 0 && source.hidden === source.cards.length) {
            source.hidden--;
        }
    }

    // Runs a card game. rules has:
    //   name       where the game is saved
    //   columns    how many cards wide the table is
    //   layout     the piles, as { name, col, row, fan, label, home }. row is 0
    //              for the top row or 1 for the columns. fan is 'down', 'right'
    //              or none. Cards on a home pile are out of play. Optional: y
    //              places a pile that many card heights down instead of by row,
    //              z stacks it over piles with a lower z, and noSlot hides its
    //              outline. col can be a fraction.
    //   deal(deck, option)               returns the piles by name
    //   canPick(piles, name, index)      can the cards from index up be moved?
    //   canDrop(piles, cards, to, from)  can they go on that pile?
    // and, if the game needs them:
    //   tall       how many card heights must fit on the table
    //   divider    a column to draw a line before in the top row
    //   options    values of the #level list
    //   makeDeck(option)                 the cards to use, instead of one deck
    //   tapTarget(piles, name, index)    where a tapped card goes, or undefined
    //   tapPile(piles, name, option)     acts on a tapped pile; true if it did
    //   selects                          true if tapping a card with no target
    //                                    selects it, to be dropped by tapping
    //                                    another
    //   play(piles, from, index, to)     makes a move, if it is more than moving
    //                                    the cards from one pile to the other
    //   settle(piles)                    makes any moves that follow by themselves
    //   isCovered(piles, name)           true to shade a pile that is blocked
    //   nextFinish(piles)                { from, to } once the game is as good as
    //                                    won, to play the rest automatically
    //   isWon(piles)                     by default, when all cards are home
    //   isStuck(piles)                   true if there are no moves left
    function createGame(rules) {
        const tableEl = document.getElementById('board');
        const movesEl = document.getElementById('moves');
        const bestEl = document.getElementById('best');
        const undoEl = document.getElementById('undo');
        const levelEl = document.getElementById('level');
        const timer = GameHub.createTimer(document.getElementById('time'), save);

        let piles = {};
        // The deal as a string, so that it can be played again.
        let firstDeal = '';
        let moves = 0;
        let history = [];
        let won = false;
        let finishing = false;
        let finishTimer = 0;
        let raiseTimer = 0;
        let option = rules.options ? rules.options[0] : 'game';
        // Fastest win in seconds for each option.
        let best = {};

        // The card picked by tapping, as { name, index }.
        let selected = null;

        const cardEls = new Map();
        const slotEls = {};
        const dividerEl = document.createElement('div');
        // Sizes in pixels, from measure().
        let size = { w: 0, h: 0, gap: 0, left: 0, height: 0 };
        // The card being pressed or dragged.
        let press = null;

        // ----- Layout -----

        function measure() {
            const { clientWidth, clientHeight } = tableEl;
            const { columns } = rules;
            const smallGap = Math.max(3, clientWidth * 0.01);
            const w = Math.floor(Math.min(
                (clientWidth - smallGap * (columns + 1)) / columns,
                clientHeight / (CARD_RATIO * (rules.tall || 3.7)),
                MAX_CARD_WIDTH,
            ));
            const spare = (clientWidth - w * columns) / (columns + 1);
            const gap = Math.min(spare, w * 0.2);
            const left = (clientWidth - w * columns - gap * (columns - 1)) / 2;
            size = { w, h: w * CARD_RATIO, gap, left, height: clientHeight };
            tableEl.style.setProperty('--w', `${w}px`);
        }

        function pileCorner({ col, row, y }) {
            const top = Math.max(6, size.gap);
            // Close up the other gaps in the top row to make room for the line.
            let shift = 0;
            if (row === 0 && rules.divider) {
                shift = col < rules.divider ? -col : rules.columns - 1 - col;
            }
            return {
                x: size.left + col * (size.w + size.gap) + shift * size.gap * 0.5,
                y: y !== undefined ? top + y * size.h
                    : row === 0 ? top
                        : top + size.h + Math.max(8, size.gap),
            };
        }

        // The place of every card in a pile.
        function cardSpots(place) {
            const { cards, hidden } = piles[place.name];
            const corner = pileCorner(place);
            if (place.fan === 'right') {
                // Only the last three are spread out.
                const spread = Math.max(0, cards.length - 3);
                return cards.map((_, i) => ({
                    x: corner.x + Math.max(0, i - spread) * size.w * 0.45,
                    y: corner.y,
                }));
            }
            if (place.fan !== 'down') {
                return cards.map(() => corner);
            }
            // Squeeze long columns so they fit on the table.
            const steps = cards.map((_, i) => size.w * (i < hidden ? 0.2 : 0.62));
            const wanted = steps.slice(0, -1).reduce((sum, step) => sum + step, 0);
            const room = size.height - corner.y - size.h - 6;
            const scale = wanted > room ? room / wanted : 1;
            let y = corner.y;
            return steps.map((step) => {
                const spot = { x: corner.x, y };
                y += step * scale;
                return spot;
            });
        }

        function placeDivider() {
            const before = pileCorner({ col: rules.divider - 1, row: 0 });
            const after = pileCorner({ col: rules.divider, row: 0 });
            moveTo(dividerEl, { x: (before.x + size.w + after.x) / 2, y: after.y });
        }

        function moveTo(el, { x, y }) {
            el.style.transform = `translate(${x}px, ${y}px)`;
        }

        function draw() {
            for (const place of rules.layout) {
                const { cards, hidden } = piles[place.name];
                const covered = Boolean(rules.isCovered && rules.isCovered(piles, place.name));
                moveTo(slotEls[place.name], pileCorner(place));
                cardSpots(place).forEach((spot, i) => {
                    const el = cardEls.get(cards[i]);
                    const level = (place.z || 0) + i + 1;
                    const where = `${place.name}:${i}`;
                    // Cards that are travelling pass over the ones that aren't.
                    el.style.zIndex = el.dataset.where === where ? level : 200 + level;
                    el.dataset.where = where;
                    el.dataset.level = level;
                    el.classList.toggle('down', i < hidden);
                    el.classList.toggle('covered', covered);
                    el.classList.toggle('selected', selected !== null
                        && selected.name === place.name && selected.index === i);
                    moveTo(el, spot);
                });
            }
            clearTimeout(raiseTimer);
            raiseTimer = setTimeout(() => {
                for (const el of cardEls.values()) {
                    if (!el.classList.contains('dragging')) {
                        el.style.zIndex = el.dataset.level;
                    }
                }
            }, MOVE_MS);
            movesEl.textContent = moves;
            undoEl.disabled = history.length === 0 || won;
            bestEl.textContent = best[option] === undefined ? '-' : GameHub.formatTime(best[option]);
        }

        // Draws without any cards sliding.
        function drawStill() {
            tableEl.classList.add('still');
            measure();
            if (rules.divider) {
                placeDivider();
            }
            draw();
            // Reading the size makes the browser apply the positions first.
            void tableEl.offsetWidth;
            tableEl.classList.remove('still');
        }

        // ----- Playing -----

        const isBusy = () => won || finishing || GameHub.isPopupOpen();

        function makeMove(from, index, to) {
            (rules.play || moveCards)(piles, from, index, to);
        }

        function change(action) {
            history.push({ piles: JSON.stringify(piles), moves });
            action();
            if (rules.settle) {
                rules.settle(piles);
            }
            selected = null;
            moves++;
            timer.start();
            draw();
            save();
            afterMove();
        }

        function afterMove() {
            const allHome = () => rules.layout
                .every(({ name, home }) => home || !piles[name].cards.length);
            if (rules.isWon ? rules.isWon(piles) : allHome()) {
                win();
                return;
            }
            if (rules.nextFinish && rules.nextFinish(piles)) {
                finishing = true;
                finishTimer = setTimeout(finishStep, MOVE_MS);
                return;
            }
            if (rules.isStuck && rules.isStuck(piles)) {
                GameHub.showPopup({
                    title: 'No Moves Left',
                    message: 'You can undo and try another way.',
                    lost: true,
                    buttons: [
                        { label: 'Undo', onClick: undo },
                        { label: 'Restart', onClick: restart },
                        { label: 'New Game', onClick: newGame },
                    ],
                    delay: POPUP_DELAY_MS,
                });
            }
        }

        function finishStep() {
            const next = rules.nextFinish(piles);
            finishing = false;
            if (next) {
                makeMove(next.from, piles[next.from].cards.length - 1, next.to);
                moves++;
                draw();
                save();
                afterMove();
                if (finishing) {
                    clearTimeout(finishTimer);
                    finishTimer = setTimeout(finishStep, FINISH_STEP_MS);
                }
            }
        }

        function win() {
            won = true;
            timer.stop();
            const seconds = timer.seconds();
            const isBest = best[option] === undefined || seconds < best[option];
            if (isBest) {
                best[option] = seconds;
            }
            draw();
            save();
            GameHub.showPopup({
                title: 'You Win!',
                message: `You finished in ${GameHub.formatTime(seconds)} and ${moves} moves.${isBest ? ' That is your best time yet!' : ''}`,
                buttons: [{ label: 'New Game', onClick: newGame }],
                delay: POPUP_DELAY_MS,
            });
        }

        function undo() {
            if (history.length && !isBusy()) {
                GameHub.hidePopup();
                const last = history.pop();
                selected = null;
                piles = JSON.parse(last.piles);
                ({ moves } = last);
                draw();
                save();
            }
        }

        function tap(name, index) {
            if (rules.tapPile && !rules.canPick(piles, name, index)) {
                const after = JSON.parse(JSON.stringify(piles));
                if (rules.tapPile(after, name, option)) {
                    change(() => { piles = after; });
                    return;
                }
            }
            if (index < 0) {
                return;
            }
            if (rules.canPick(piles, name, index)) {
                const to = rules.tapTarget ? rules.tapTarget(piles, name, index) : undefined;
                if (to !== undefined) {
                    change(() => makeMove(name, index, to));
                    return;
                }
                if (rules.selects) {
                    tapSelect(name, index);
                    return;
                }
            }
            const el = cardEls.get(piles[name].cards[index]);
            el.classList.remove('shake');
            void el.offsetWidth;
            el.classList.add('shake');
        }

        // Selects a card, or plays the one already selected onto this one.
        function tapSelect(name, index) {
            if (selected && selected.name !== name) {
                const { name: from, index: fromIndex } = selected;
                if (rules.canDrop(piles, piles[from].cards.slice(fromIndex), name, from)) {
                    change(() => makeMove(from, fromIndex, name));
                    return;
                }
            }
            const isSame = selected && selected.name === name && selected.index === index;
            selected = isSame ? null : { name, index };
            draw();
        }

        // ----- Dragging -----

        function pressedPlace(target) {
            const cardEl = target.closest('.card');
            if (cardEl) {
                const [name, index] = cardEl.dataset.where.split(':');
                return { name, index: Number(index) };
            }
            const slotEl = target.closest('.slot');
            return slotEl ? { name: slotEl.dataset.name, index: -1 } : null;
        }

        // The pile under a dragged card that can take it, by most overlap.
        function dropTarget(cards, from, x, y) {
            let target;
            let most = 0;
            for (const place of rules.layout) {
                if (place.name === from || !rules.canDrop(piles, cards, place.name, from)) {
                    continue;
                }
                const corner = pileCorner(place);
                const bottom = place.fan === 'down' ? size.height : corner.y + size.h;
                const across = size.w - Math.abs(x - corner.x);
                const down = Math.min(y + size.h, bottom) - Math.max(y, corner.y);
                if (across > 0 && down > 0 && across * down > most) {
                    most = across * down;
                    target = place.name;
                }
            }
            return target;
        }

        function endPress() {
            const ended = press;
            press = null;
            if (ended && ended.spots) {
                ended.cards.forEach((card) => cardEls.get(card).classList.remove('dragging'));
            }
            return ended;
        }

        tableEl.addEventListener('pointerdown', (event) => {
            if (!event.isPrimary || event.button !== 0 || isBusy()) {
                return;
            }
            const place = pressedPlace(event.target);
            if (place) {
                press = { ...place, x: event.clientX, y: event.clientY, spots: null };
                try {
                    tableEl.setPointerCapture(event.pointerId);
                } catch {
                    // The pointer has already gone. The press still works.
                }
            }
        });

        tableEl.addEventListener('pointermove', (event) => {
            if (!press || !event.isPrimary) {
                return;
            }
            const dx = event.clientX - press.x;
            const dy = event.clientY - press.y;
            if (!press.spots) {
                if (press.index < 0 || Math.hypot(dx, dy) < DRAG_START
                    || !rules.canPick(piles, press.name, press.index)) {
                    return;
                }
                const place = rules.layout.find(({ name }) => name === press.name);
                press.spots = cardSpots(place).slice(press.index);
                press.cards = piles[press.name].cards.slice(press.index);
            }
            press.cards.forEach((card, i) => {
                const el = cardEls.get(card);
                el.classList.add('dragging');
                el.style.zIndex = 500 + i;
                moveTo(el, { x: press.spots[i].x + dx, y: press.spots[i].y + dy });
            });
        });

        tableEl.addEventListener('pointerup', (event) => {
            if (!press || !event.isPrimary) {
                return;
            }
            const { name, index, x, y, spots, cards } = endPress();
            if (!spots) {
                tap(name, index);
                return;
            }
            const to = dropTarget(
                cards,
                name,
                spots[0].x + event.clientX - x,
                spots[0].y + event.clientY - y,
            );
            if (to === undefined) {
                draw();
            } else {
                change(() => makeMove(name, index, to));
            }
        });

        tableEl.addEventListener('pointercancel', () => {
            if (endPress()) {
                draw();
            }
        });

        // ----- Setup -----

        function save() {
            GameHub.save(rules.name, {
                piles, firstDeal, moves, option, won, seconds: timer.seconds(), best,
            });
        }

        function begin() {
            clearTimeout(finishTimer);
            endPress();
            finishing = false;
            won = false;
            history = [];
            selected = null;
            if (levelEl) {
                levelEl.value = option;
            }
        }

        function restart() {
            GameHub.hidePopup();
            begin();
            piles = JSON.parse(firstDeal);
            buildCards();
            moves = 0;
            timer.reset();
            draw();
            save();
        }

        function newGame() {
            const deck = rules.makeDeck ? rules.makeDeck(option) : oneDeck();
            firstDeal = JSON.stringify(rules.deal(shuffle(deck), option));
            restart();
        }

        function canRestore(saved) {
            if (saved.won || !saved.piles || typeof saved.firstDeal !== 'string') {
                return false;
            }
            const cardsIn = (from) => rules.layout
                .flatMap(({ name }) => from[name]?.cards ?? []).sort((a, b) => a - b).join();
            try {
                return cardsIn(saved.piles) === cardsIn(JSON.parse(saved.firstDeal))
                    && cardsIn(saved.piles) !== '';
            } catch {
                return false;
            }
        }

        // Makes the elements for the cards in this deal, reusing any there are.
        function buildCards() {
            const inPlay = new Set(rules.layout.flatMap(({ name }) => piles[name].cards));
            cardEls.forEach((el, card) => {
                if (!inPlay.has(card)) {
                    el.remove();
                    cardEls.delete(card);
                }
            });
            inPlay.forEach((card) => {
                if (cardEls.has(card)) {
                    return;
                }
                const suit = SUITS[suitOf(card)] + AS_TEXT;
                const el = document.createElement('div');
                el.className = isRed(card) ? 'card red' : 'card';
                el.dataset.where = ':0';
                el.innerHTML = `<span class="corner">${RANKS[rankOf(card) - 1]}${suit}</span><span class="pip">${suit}</span>`;
                cardEls.set(card, el);
                tableEl.append(el);
            });
        }

        function buildTable() {
            if (rules.divider) {
                dividerEl.className = 'divider';
                tableEl.append(dividerEl);
            }
            for (const { name, label, noSlot } of rules.layout) {
                const el = document.createElement('div');
                el.className = 'slot';
                el.hidden = Boolean(noSlot);
                el.dataset.name = name;
                el.textContent = label ? label + AS_TEXT : '';
                slotEls[name] = el;
                tableEl.append(el);
            }
        }

        function start() {
            buildTable();
            measure();
            const saved = GameHub.load(rules.name);
            best = saved.best || {};
            if (rules.options && rules.options.includes(saved.option)) {
                option = saved.option;
            }
            if (canRestore(saved)) {
                begin();
                ({ piles, firstDeal, moves } = saved);
                buildCards();
                timer.reset(saved.seconds || 0);
                drawStill();
                afterMove();
            } else {
                newGame();
                drawStill();
            }
            new ResizeObserver(drawStill).observe(tableEl);
        }

        document.addEventListener('keydown', (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                event.preventDefault();
                undo();
            }
        });

        undoEl.addEventListener('click', undo);
        document.getElementById('restart').addEventListener('click', restart);
        document.getElementById('new-game').addEventListener('click', newGame);
        if (levelEl) {
            levelEl.addEventListener('change', () => {
                option = levelEl.value;
                newGame();
            });
        }

        start();
    }

    return {
        createGame, moveCards, suitOf, rankOf, isRed, stacksOn, isNextHome,
    };
})();
