(() => {
    'use strict';

    const { moveCards, suitOf, rankOf } = Cards;
    const RUN = 13;
    const COPIES = 8;
    // Each stock pile is one deal, so the player can see how many are left.
    const STOCKS = ['stock0', 'stock1', 'stock2', 'stock3', 'stock4'];
    const HOMES = Array.from({ length: COPIES }, (_, i) => `home${i}`);
    const COLUMNS = Array.from({ length: 10 }, (_, i) => `col${i}`);
    const LONG_COLUMNS = 4;

    // ----- Dealing -----

    // Eight sets of 13 cards, shared evenly between the suits in play.
    function makeDeck(option) {
        const suits = Number(option);
        return Array.from({ length: COPIES * RUN }, (_, i) => {
            const set = Math.floor(i / RUN);
            return Math.floor(set / suits) * 52 + (set % suits) * RUN + i % RUN;
        });
    }

    function deal(deck) {
        const piles = {};
        HOMES.forEach((name) => { piles[name] = { cards: [], hidden: 0 }; });
        COLUMNS.forEach((name, i) => {
            const cards = deck.splice(0, i < LONG_COLUMNS ? 6 : 5);
            piles[name] = { cards, hidden: cards.length - 1 };
        });
        STOCKS.forEach((name) => {
            piles[name] = { cards: deck.splice(0, COLUMNS.length), hidden: COLUMNS.length };
        });
        return piles;
    }

    // ----- Rules -----

    const isEmpty = (piles, name) => piles[name].cards.length === 0;

    const follows = (card, onto) => rankOf(card) === rankOf(onto) - 1;
    const joins = (card, onto) => follows(card, onto) && suitOf(card) === suitOf(onto);

    // Where the run of one suit at the end of a pile starts.
    function runStart({ cards, hidden }) {
        let start = cards.length - 1;
        while (start > hidden && joins(cards[start], cards[start - 1])) {
            start--;
        }
        return start;
    }

    function canPick(piles, name, index) {
        return COLUMNS.includes(name) && index >= 0 && index >= runStart(piles[name]);
    }

    function canDrop(piles, cards, to) {
        return COLUMNS.includes(to)
            && (isEmpty(piles, to) || follows(cards[0], piles[to].cards.at(-1)));
    }

    function tapTarget(piles, name, index) {
        const { cards } = piles[name];
        const card = cards[index];
        const runLength = (to) => piles[to].cards.length - runStart(piles[to]);
        // The cards this would leave behind from its own run.
        const left = index - runStart(piles[name]);
        const fits = COLUMNS.filter((to) => to !== name && canDrop(piles, [card], to));
        const others = fits.filter((to) => !isEmpty(piles, to));

        // Splitting a run is only worth it to make a longer one.
        const [longest] = others
            .filter((to) => joins(card, piles[to].cards.at(-1)) && runLength(to) > left)
            .sort((a, b) => runLength(b) - runLength(a));
        if (longest) {
            return longest;
        }
        // Splitting a run to go on another suit only makes things worse.
        if (left === 0 && others.length) {
            return others[0];
        }
        // Moving a whole column to an empty one does nothing.
        return index > 0 ? fits.find((to) => isEmpty(piles, to)) : undefined;
    }

    // Deals a card to every column from the last stock pile.
    function tapPile(piles, name) {
        const from = STOCKS.findLast((stock) => !isEmpty(piles, stock));
        if (!STOCKS.includes(name) || !from) {
            return false;
        }
        COLUMNS.forEach((to) => piles[to].cards.push(piles[from].cards.pop()));
        piles[from].hidden = 0;
        return true;
    }

    // Sends home every complete run from king to ace.
    function settle(piles) {
        for (const name of COLUMNS) {
            const start = runStart(piles[name]);
            if (piles[name].cards.length - start === RUN) {
                const home = HOMES.find((to) => isEmpty(piles, to));
                moveCards(piles, name, start, home);
                // Leave the king showing.
                piles[home].cards.reverse();
            }
        }
    }

    function isStuck(piles) {
        const canMove = (name) => piles[name].cards
            .some((card, i) => canPick(piles, name, i)
                && COLUMNS.some((to) => to !== name && canDrop(piles, [card], to)));
        return STOCKS.every((name) => isEmpty(piles, name)) && !COLUMNS.some(canMove);
    }

    Cards.createGame({
        name: 'spider-solitaire',
        columns: COLUMNS.length,
        // Smaller cards leave more room for long columns on short screens.
        tall: 5.5,
        options: ['1', '2', '4'],
        layout: [
            ...STOCKS.map((name, i) => ({
                name, col: i * 0.2, row: 0, z: i * COLUMNS.length, noSlot: i > 0,
            })),
            ...HOMES.map((name, i) => ({ name, col: i + 2, row: 0, label: 'K', home: true })),
            ...COLUMNS.map((name, i) => ({ name, col: i, row: 1, fan: 'down' })),
        ],
        makeDeck,
        deal,
        canPick,
        canDrop,
        tapTarget,
        tapPile,
        settle,
        isStuck,
    });
})();
