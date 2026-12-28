(() => {
    'use strict';

    const { rankOf, stacksOn, isNextHome } = Cards;
    const HOMES = ['home0', 'home1', 'home2', 'home3'];
    const COLUMNS = ['col0', 'col1', 'col2', 'col3', 'col4', 'col5', 'col6'];

    function deal(deck) {
        const piles = { stock: null, waste: { cards: [], hidden: 0 } };
        HOMES.forEach((name) => { piles[name] = { cards: [], hidden: 0 }; });
        COLUMNS.forEach((name, i) => {
            piles[name] = { cards: deck.splice(0, i + 1), hidden: i };
        });
        piles.stock = { cards: deck, hidden: deck.length };
        return piles;
    }

    function canPick(piles, name, index) {
        const { cards, hidden } = piles[name];
        if (index < 0 || name === 'stock') {
            return false;
        }
        return COLUMNS.includes(name) ? index >= hidden : index === cards.length - 1;
    }

    function canDrop(piles, cards, to) {
        if (HOMES.includes(to)) {
            return cards.length === 1 && isNextHome(cards[0], piles[to]);
        }
        if (!COLUMNS.includes(to)) {
            return false;
        }
        const top = piles[to].cards.at(-1);
        return top === undefined ? rankOf(cards[0]) === 13 : stacksOn(cards[0], top);
    }

    function tapTarget(piles, name, index) {
        const cards = piles[name].cards.slice(index);
        const home = HOMES.includes(name) ? undefined : HOMES.find((to) => canDrop(piles, cards, to));
        if (home) {
            return home;
        }
        const isColumn = COLUMNS.includes(name);
        return COLUMNS.find((to) => to !== name && canDrop(piles, cards, to)
            // Moving a king from one empty column to another does nothing.
            && !(isColumn && index === 0 && !piles[to].cards.length));
    }

    // Turns cards from the stock, or turns the waste back over when it is empty.
    function tapPile(piles, name, option) {
        const { stock, waste } = piles;
        if (name !== 'stock' || (!stock.cards.length && !waste.cards.length)) {
            return false;
        }
        if (stock.cards.length) {
            waste.cards.push(...stock.cards.splice(-Number(option)).reverse());
        } else {
            stock.cards = waste.cards.reverse();
            waste.cards = [];
        }
        stock.hidden = stock.cards.length;
        return true;
    }

    // Once every card is face up on the columns, the rest plays itself.
    function nextFinish(piles) {
        if (piles.stock.cards.length || piles.waste.cards.length
            || COLUMNS.some((name) => piles[name].hidden)) {
            return null;
        }
        for (const from of COLUMNS) {
            const top = piles[from].cards.at(-1);
            const to = top === undefined ? undefined : HOMES.find((name) => isNextHome(top, piles[name]));
            if (to) {
                return { from, to };
            }
        }
        return null;
    }

    Cards.createGame({
        name: 'solitaire',
        columns: 7,
        options: ['1', '3'],
        layout: [
            { name: 'stock', col: 0, row: 0, label: '↻' },
            { name: 'waste', col: 1, row: 0, fan: 'right' },
            ...HOMES.map((name, i) => ({ name, col: i + 3, row: 0, label: 'A', home: true })),
            ...COLUMNS.map((name, i) => ({ name, col: i, row: 1, fan: 'down' })),
        ],
        deal,
        canPick,
        canDrop,
        tapTarget,
        tapPile,
        nextFinish,
    });
})();
