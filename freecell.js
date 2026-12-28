(() => {
    'use strict';

    const { stacksOn, isNextHome } = Cards;
    const CELLS = ['cell0', 'cell1', 'cell2', 'cell3'];
    const HOMES = ['home0', 'home1', 'home2', 'home3'];
    const COLUMNS = ['col0', 'col1', 'col2', 'col3', 'col4', 'col5', 'col6', 'col7'];

    function deal(deck) {
        const piles = {};
        [...CELLS, ...HOMES, ...COLUMNS].forEach((name) => { piles[name] = { cards: [], hidden: 0 }; });
        deck.forEach((card, i) => piles[COLUMNS[i % 8]].cards.push(card));
        return piles;
    }

    const isEmpty = (piles, name) => piles[name].cards.length === 0;

    function canPick(piles, name, index) {
        const { cards } = piles[name];
        if (index < 0 || HOMES.includes(name)) {
            return false;
        }
        return cards.slice(index).every((card, i, run) => i === 0 || stacksOn(card, run[i - 1]));
    }

    // Moving several cards stands for moving them one by one through the free
    // cells and empty columns, so those limit how many can go at once.
    function mostCards(piles, to) {
        const cells = CELLS.filter((name) => isEmpty(piles, name)).length;
        const columns = COLUMNS.filter((name) => name !== to && isEmpty(piles, name)).length;
        return (cells + 1) * 2 ** columns;
    }

    function canDrop(piles, cards, to) {
        if (CELLS.includes(to)) {
            return cards.length === 1 && isEmpty(piles, to);
        }
        if (HOMES.includes(to)) {
            return cards.length === 1 && isNextHome(cards[0], piles[to]);
        }
        return cards.length <= mostCards(piles, to)
            && (isEmpty(piles, to) || stacksOn(cards[0], piles[to].cards.at(-1)));
    }

    function tapTarget(piles, name, index) {
        const cards = piles[name].cards.slice(index);
        const fits = (to) => to !== name && canDrop(piles, cards, to);
        const fromCell = CELLS.includes(name);
        // Moving a whole column to an empty one does nothing.
        const fitsEmpty = (to) => fits(to) && isEmpty(piles, to) && (fromCell || index > 0);
        return HOMES.find(fits)
            ?? COLUMNS.find((to) => fits(to) && !isEmpty(piles, to))
            ?? (cards.length > 1 || fromCell ? COLUMNS.find(fitsEmpty) : undefined)
            ?? (fromCell ? undefined : CELLS.find(fits))
            ?? COLUMNS.find(fitsEmpty);
    }

    const topCards = (piles) => [...CELLS, ...COLUMNS]
        .filter((name) => !isEmpty(piles, name))
        .map((name) => ({ from: name, card: piles[name].cards.at(-1) }));

    // Once no card is under a lower one, the rest plays itself.
    function nextFinish(piles) {
        const inOrder = COLUMNS.every((name) => piles[name].cards
            .every((card, i, cards) => i === 0 || Cards.rankOf(card) <= Cards.rankOf(cards[i - 1])));
        if (!inOrder) {
            return null;
        }
        for (const { from, card } of topCards(piles)) {
            const to = HOMES.find((name) => isNextHome(card, piles[name]));
            if (to) {
                return { from, to };
            }
        }
        return null;
    }

    function isStuck(piles) {
        return !topCards(piles).some(({ from, card }) => [...CELLS, ...HOMES, ...COLUMNS]
            .some((to) => to !== from && canDrop(piles, [card], to)));
    }

    Cards.createGame({
        name: 'freecell',
        columns: 8,
        divider: 4,
        layout: [
            ...CELLS.map((name, i) => ({ name, col: i, row: 0 })),
            ...HOMES.map((name, i) => ({ name, col: i + 4, row: 0, label: 'A', home: true })),
            ...COLUMNS.map((name, i) => ({ name, col: i, row: 1, fan: 'down' })),
        ],
        deal,
        canPick,
        canDrop,
        tapTarget,
        nextFinish,
        isStuck,
    });
})();
