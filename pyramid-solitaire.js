(() => {
    'use strict';

    const { rankOf } = Cards;
    const ROWS = 7;
    const TOTAL = 13;
    // How far down each row starts from the one before, in card heights.
    const ROW_STEP = 0.5;

    // Limits on checking that a deal can be won.
    const MAX_STEPS = 20000;
    const MAX_DEALS = 40;

    // The pyramid from the top down. over is the two places that cover a card.
    const PLACES = [];
    for (let row = 0; row < ROWS; row++) {
        for (let i = 0; i <= row; i++) {
            const at = PLACES.length;
            PLACES.push({
                name: `card${at}`,
                row,
                col: (ROWS - 1 - row) / 2 + i,
                over: row === ROWS - 1 ? [] : [at + row + 1, at + row + 2],
            });
        }
    }
    const PYRAMID = PLACES.map(({ name }) => name);

    // ----- Rules -----

    const topOf = (piles, name) => piles[name].cards.at(-1);
    const isEmpty = (piles, name) => piles[name].cards.length === 0;
    const isKing = (card) => rankOf(card) === TOTAL;
    const isPair = (a, b) => rankOf(a) + rankOf(b) === TOTAL;

    function isCovered(piles, name) {
        const at = PYRAMID.indexOf(name);
        return at >= 0 && PLACES[at].over.some((other) => !isEmpty(piles, PYRAMID[other]));
    }

    // The cards that can be played: open ones on the pyramid and the top of the waste.
    const isFree = (piles, name) => (name === 'waste' || PYRAMID.includes(name))
        && !isEmpty(piles, name) && !isCovered(piles, name);

    const canPick = (piles, name, index) => isFree(piles, name)
        && index === piles[name].cards.length - 1;

    function canDrop(piles, [card], to) {
        return to === 'done' ? isKing(card) : isFree(piles, to) && isPair(card, topOf(piles, to));
    }

    function play(piles, from, index, to) {
        piles.done.cards.push(piles[from].cards.pop());
        if (to !== 'done') {
            piles.done.cards.push(piles[to].cards.pop());
        }
    }

    const tapTarget = (piles, name) => (isKing(topOf(piles, name)) ? 'done' : undefined);

    // Turns a card from the stock, or turns the waste back over when it is empty.
    function tapPile(piles, name) {
        const { stock, waste } = piles;
        if (name !== 'stock' || (!stock.cards.length && !waste.cards.length)) {
            return false;
        }
        if (stock.cards.length) {
            waste.cards.push(stock.cards.pop());
        } else {
            stock.cards = waste.cards.reverse();
            waste.cards = [];
        }
        stock.hidden = stock.cards.length;
        return true;
    }

    const isWon = (piles) => PYRAMID.every((name) => isEmpty(piles, name));

    // Every stock and waste card comes to the top of the waste sooner or later.
    // Two of them can never be paired, so only the pyramid's open cards matter.
    function isStuck(piles) {
        const open = PYRAMID.filter((name) => isFree(piles, name)).map((name) => topOf(piles, name));
        const partners = [...open, ...piles.stock.cards, ...piles.waste.cards];
        return !open.some((card) => isKing(card) || partners.some((other) => isPair(card, other)));
    }

    // ----- Dealing -----

    // For each place, the places it covers, directly or not, and those covering it.
    const RELATED = PLACES.map(() => 0);
    PLACES.forEach((_, start) => {
        const queue = [...PLACES[start].over];
        for (const at of queue) {
            RELATED[start] |= 1 << at;
            RELATED[at] |= 1 << start;
            queue.push(...PLACES[at].over);
        }
    });
    const COVERS = PLACES.map(({ over }) => over.reduce((bits, at) => bits | 1 << at, 0));

    // Looks for a way to clear the pyramid. The order of the stock makes no
    // difference, so it is only counted by rank. Gives up after MAX_STEPS.
    function canWin(deck) {
        const ranks = deck.slice(0, PLACES.length).map(rankOf);
        const stock = Array(TOTAL + 1).fill(0);
        deck.slice(PLACES.length).forEach((card) => { stock[rankOf(card)]++; });
        const seen = new Set();

        // A card is lost if its last partners all cover it or are covered by it.
        const isLost = (left) => ranks.some((rank, at) => (left & 1 << at) !== 0
            && rank !== TOTAL && !stock[TOTAL - rank]
            && !ranks.some((other, i) => other === TOTAL - rank
                && (left & ~RELATED[at] & 1 << i) !== 0));

        // left has a bit for each card still on the pyramid.
        function search(left) {
            if (left === 0) {
                return true;
            }
            // The cards left and half of the stock counts give the other half.
            const key = stock.slice(1, 7).reduce((sum, count) => sum * 5 + count, 0) * 2 ** 28 + left;
            if (seen.has(key) || seen.size >= MAX_STEPS) {
                return false;
            }
            seen.add(key);
            const open = [];
            for (let at = 0; at < ranks.length; at++) {
                if (left & 1 << at && !(left & COVERS[at])) {
                    open.push(at);
                }
            }
            const king = open.find((at) => ranks[at] === TOTAL);
            if (king !== undefined) {
                return search(left & ~(1 << king));
            }
            if (isLost(left)) {
                return false;
            }
            return open.some((a) => {
                const other = TOTAL - ranks[a];
                if (open.some((b) => b > a && ranks[b] === other && search(left & ~(1 << a | 1 << b)))) {
                    return true;
                }
                if (!stock[other]) {
                    return false;
                }
                stock[other]--;
                const found = search(left & ~(1 << a));
                stock[other]++;
                return found;
            });
        }

        return search(2 ** PLACES.length - 1);
    }

    function reshuffle(deck) {
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
    }

    function deal(deck) {
        for (let tries = 1; tries < MAX_DEALS && !canWin(deck); tries++) {
            reshuffle(deck);
        }
        const piles = { waste: { cards: [], hidden: 0 }, done: { cards: [], hidden: 0 } };
        PYRAMID.forEach((name, i) => { piles[name] = { cards: [deck[i]], hidden: 0 }; });
        const stock = deck.slice(PLACES.length);
        piles.stock = { cards: stock, hidden: stock.length };
        return piles;
    }

    // The corners beside the top of the pyramid have room for the other piles.
    Cards.createGame({
        name: 'pyramid-solitaire',
        columns: ROWS,
        tall: 4.25,
        selects: true,
        layout: [
            { name: 'stock', col: 0, y: 0, label: '↻' },
            { name: 'waste', col: 1, y: 0 },
            { name: 'done', col: 6, y: 0, home: true },
            ...PLACES.map(({ name, row, col }) => ({
                name, col, y: row * ROW_STEP, z: row, noSlot: true,
            })),
        ],
        deal,
        canPick,
        canDrop,
        tapTarget,
        tapPile,
        play,
        isCovered,
        isWon,
        isStuck,
    });
})();
