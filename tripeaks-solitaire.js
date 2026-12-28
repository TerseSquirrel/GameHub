(() => {
    'use strict';

    const { rankOf } = Cards;
    // The columns of the peaks' cards, row by row from the top.
    const ROWS = [
        [1.5, 4.5, 7.5],
        [1, 2, 4, 5, 7, 8],
        [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5],
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    ];
    const SPOTS = ROWS.flatMap((cols, row) => cols.map((col) => ({ col, row })));
    const PEAKS = SPOTS.map((_, i) => `peak${i}`);
    // For each spot, the two in the next row that lie over it.
    const COVERS = SPOTS.map(({ col, row }) => SPOTS.flatMap((spot, i) => (
        spot.row === row + 1 && Math.abs(spot.col - col) === 0.5 ? [i] : []
    )));
    // The same as bits, for the solver.
    const COVER_BITS = COVERS.map((over) => over.reduce((bits, i) => bits | (1 << i), 0));
    const ALL_BITS = 2 ** SPOTS.length - 1;

    // Nearly nine in ten deals are solved within this many positions.
    const SOLVER_LIMIT = 20000;
    const DEAL_TRIES = 40;

    const COLUMNS = 10;
    const CARD_RATIO = 1.4;
    const TALL = 4.1;
    // On tall phones, narrow cards are made this much taller, and the stock and
    // waste this much bigger. The CSS for .roomy uses the same numbers.
    const ROOMY_HEIGHT = 1.4;
    const ROOMY_SCALE = 1.7;

    const tableEl = document.getElementById('board');

    // ----- Rules -----

    // Kings and aces are neighbors.
    function areNeighbors(rank, other) {
        const apart = Math.abs(rank - other);
        return apart === 1 || apart === 12;
    }

    const isFilled = (piles, i) => piles[PEAKS[i]].cards.length > 0;
    const isCovered = (piles, i) => COVERS[i].some((over) => isFilled(piles, over));

    // Turns over the cards that are no longer covered.
    function settle(piles) {
        PEAKS.forEach((name, i) => {
            piles[name].hidden = isFilled(piles, i) && isCovered(piles, i) ? 1 : 0;
        });
        piles.stock.hidden = piles.stock.cards.length;
    }

    function canPick(piles, name, index) {
        const i = PEAKS.indexOf(name);
        return i >= 0 && index === 0 && !isCovered(piles, i);
    }

    const canDrop = (piles, cards, to) => to === 'waste'
        && areNeighbors(rankOf(cards[0]), rankOf(piles.waste.cards.at(-1)));

    const tapTarget = (piles, name) => (
        canDrop(piles, piles[name].cards, 'waste') ? 'waste' : undefined
    );

    function tapPile(piles, name) {
        if (name !== 'stock' || !piles.stock.cards.length) {
            return false;
        }
        piles.waste.cards.push(piles.stock.cards.pop());
        return true;
    }

    const isWon = (piles) => PEAKS.every((_, i) => !isFilled(piles, i));

    const isStuck = (piles) => !piles.stock.cards.length && !PEAKS.some((name, i) => (
        isFilled(piles, i) && !isCovered(piles, i) && tapTarget(piles, name)
    ));

    // ----- Dealing -----

    // Looks for a way to clear the peaks. A position is the cards left, how many
    // stock cards have been turned and the rank on the waste.
    function canWin(deck) {
        const ranks = deck.map(rankOf);
        const firstTurn = SPOTS.length;
        const seen = new Set();

        function search(left, turned, rank) {
            if (left === 0) {
                return true;
            }
            const key = (left * 32 + turned) * 16 + rank;
            if (seen.has(key) || seen.size >= SOLVER_LIMIT) {
                return false;
            }
            seen.add(key);
            for (let i = SPOTS.length - 1; i >= 0; i--) {
                if (left & (1 << i) && !(left & COVER_BITS[i]) && areNeighbors(ranks[i], rank)
                    && search(left & ~(1 << i), turned, ranks[i])) {
                    return true;
                }
            }
            const next = firstTurn + turned + 1;
            return next < ranks.length && search(left, turned + 1, ranks[next]);
        }

        return search(ALL_BITS, 0, ranks[firstTurn]);
    }

    function shuffle(deck) {
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
    }

    // The deck is the peaks' cards, the first waste card, then the stock in the
    // order it is turned.
    function deal(deck) {
        for (let i = 0; i < DEAL_TRIES && !canWin(deck); i++) {
            shuffle(deck);
        }
        const piles = {
            waste: { cards: [deck[SPOTS.length]], hidden: 0 },
            stock: { cards: deck.slice(SPOTS.length + 1).reverse(), hidden: 0 },
        };
        PEAKS.forEach((name, i) => { piles[name] = { cards: [deck[i]], hidden: 0 }; });
        settle(piles);
        return piles;
    }

    // ----- Layout -----

    const layout = [
        ...PEAKS.map((name, i) => ({
            name, col: SPOTS[i].col, row: SPOTS[i].row, y: 0, z: SPOTS[i].row, noSlot: true,
        })),
        { name: 'stock', col: 0, row: 4, y: 0 },
        { name: 'waste', col: 0, row: 4, y: 0 },
    ];

    // Spreads the rows over the height of the table. Heights are in cards, which
    // are sized the same way as in cards.js.
    function arrange() {
        const { clientWidth, clientHeight } = tableEl;
        const edge = Math.max(3, clientWidth * 0.01);
        const width = Math.floor(Math.min(
            (clientWidth - edge * (COLUMNS + 1)) / COLUMNS,
            clientHeight / (CARD_RATIO * TALL),
        ));
        const height = width * CARD_RATIO;
        const room = clientHeight / height;
        const isRoomy = width < 45 && room > 8;
        tableEl.classList.toggle('roomy', isRoomy);

        const card = isRoomy ? ROOMY_HEIGHT : 1;
        const bottom = isRoomy ? ROOMY_SCALE : 1;
        const step = card * Math.min(0.8, Math.max(0.5, (room - card - bottom - 0.6) / (3 * card)));
        const spare = room - card - 3 * step - bottom;
        // cards.js starts a little way down the table already.
        const top = spare * 0.3 - 6 / height;
        const stockTop = top + 3 * step + card + spare * 0.4;
        for (const place of layout) {
            // The bigger cards are centered on the usual place.
            place.y = place.row < ROWS.length ? top + place.row * step : stockTop + (bottom - 1) / 2;
        }
        const [stock, waste] = layout.slice(-2);
        const middle = (COLUMNS - 1) / 2;
        const apart = isRoomy ? 0.9 : 0.6;
        stock.col = middle - apart;
        waste.col = middle + apart;
        tableEl.style.setProperty('--stock-middle', `${(stockTop + bottom / 2) * height + 6}px`);
    }

    // ----- Stock count -----

    const countEl = document.createElement('div');

    function showCount() {
        const count = tableEl.querySelectorAll('.card[data-where^="stock:"]').length;
        countEl.innerHTML = `<b>${count}</b> left`;
    }

    // Undo and restart change the stock too, so watch the cards themselves.
    function buildCount() {
        countEl.className = 'stock-count';
        tableEl.append(countEl);
        showCount();
        new MutationObserver(showCount).observe(tableEl, {
            subtree: true, attributeFilter: ['data-where'],
        });
    }

    // Lets the CSS leave the small suit out where cards are narrow.
    function splitCorners() {
        for (const el of tableEl.querySelectorAll('.corner')) {
            const [, rank, suit] = el.textContent.match(/^(\w+)(.*)$/);
            el.innerHTML = `${rank}<span class="corner-suit">${suit}</span>`;
        }
    }

    // ----- Setup -----

    arrange();
    // Made before the one in cards.js, so the places are ready when it draws.
    new ResizeObserver(arrange).observe(tableEl);

    Cards.createGame({
        name: 'tripeaks-solitaire',
        columns: COLUMNS,
        tall: TALL,
        layout,
        deal,
        canPick,
        canDrop,
        tapTarget,
        tapPile,
        settle,
        isWon,
        isStuck,
    });

    splitCorners();
    buildCount();
})();
