// The rules of Trios, shared by the page and the online rooms.
globalThis.TriosRules = (() => {
    'use strict';

    // Each card has this many features, and each feature comes in three kinds. A
    // card is a number from 0, and its digits in base three are its features.
    const FEATURES = 4;
    const KINDS = 3;
    const CARDS = KINDS ** FEATURES;
    const DEALT = 12;
    const PENALTY = 1;

    const featuresOf = (card) => Array.from({ length: FEATURES },
        (_, i) => Math.floor(card / KINDS ** i) % KINDS);

    // The features that are neither all the same nor all different.
    function misfits(cards) {
        const features = cards.map(featuresOf);
        return Array.from({ length: FEATURES }, (_, i) => i)
            .filter((i) => new Set(features.map((kinds) => kinds[i])).size === 2);
    }

    const isTrio = (cards) => misfits(cards).length === 0;

    // The only card that makes a trio with two others.
    function thirdFor(a, b) {
        const [first, second] = [featuresOf(a), featuresOf(b)];
        return first.reduce((card, kind, i) => (
            card + ((2 * KINDS - kind - second[i]) % KINDS) * KINDS ** i), 0);
    }

    function findTrios(table) {
        const trios = [];
        table.forEach((a, i) => {
            for (let j = i + 1; j < table.length; j++) {
                const third = table.indexOf(thirdFor(a, table[j]));
                if (third > j) {
                    trios.push([a, table[j], table[third]]);
                }
            }
        });
        return trios;
    }

    function hasTrio(table) {
        const here = new Set(table);
        return table.some((a, i) => table.some((b, j) => j > i && here.has(thirdFor(a, b))));
    }

    function shuffle(list) {
        const shuffled = [...list];
        const random = crypto.getRandomValues(new Uint32Array(list.length));
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = random[i] % (i + 1);
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    // Deals three more at a time until there is a trio, or no cards are left.
    function fill({ table, deck }) {
        let dealt = Math.max(0, DEALT - table.length);
        while (dealt < deck.length && !hasTrio([...table, ...deck.slice(0, dealt)])) {
            dealt += KINDS;
        }
        return { table: [...table, ...deck.slice(0, dealt)], deck: deck.slice(dealt) };
    }

    // ----- Playing -----

    // state has:
    //   table, deck  cards
    //   scores       points
    //   out          who has left
    //   claims       how many there have been
    //   latest       the last claim, { seat, cards, isRight }, or null
    //   isOver       whether no trios are left
    function start(starter, count) {
        return {
            ...fill({ table: [], deck: shuffle(Array.from({ length: CARDS }, (_, card) => card)) }),
            count,
            scores: Array(count).fill(0),
            out: Array(count).fill(false),
            claims: 0,
            latest: null,
            isOver: false,
        };
    }

    // Puts new cards where the old ones were, unless there are plenty without.
    function takeTrio({ table, deck }, cards) {
        const isFull = table.length - cards.length >= DEALT;
        const fresh = isFull ? [] : deck.slice(0, cards.length);
        const next = table.flatMap((card) => {
            const place = cards.indexOf(card);
            return place < 0 ? [card] : place < fresh.length ? [fresh[place]] : [];
        });
        return fill({ table: next, deck: deck.slice(fresh.length) });
    }

    // A move is a list of three cards. Everyone plays at once, so someone else may
    // have just taken one of them. That is ignored and costs nothing.
    function play(state, seat, move) {
        if (state.out[seat] !== false || result(state) || !Array.isArray(move)
            || move.length !== KINDS || new Set(move).size !== KINDS
            || !move.every((card) => Number.isInteger(card) && state.table.includes(card))) {
            return null;
        }
        const cards = [...move];
        const isRight = isTrio(cards);
        const next = {
            ...state,
            ...(isRight ? takeTrio(state, cards) : {}),
            scores: state.scores.map((score, i) => (
                i === seat ? score + (isRight ? 1 : -PENALTY) : score)),
            claims: state.claims + 1,
            latest: { seat, cards, isRight },
        };
        return { ...next, isOver: isRight && !hasTrio(next.table) };
    }

    function result({ out, scores, isOver }) {
        const left = out.map((_, seat) => seat).filter((seat) => !out[seat]);
        if (left.length < 2) {
            return { winners: left, reason: 'Everyone else left.' };
        }
        if (!isOver) {
            return null;
        }
        const best = Math.max(...left.map((seat) => scores[seat]));
        return {
            winners: left.filter((seat) => scores[seat] === best),
            reason: `No trios are left. ${best} ${best === 1 ? 'point' : 'points'}.`,
        };
    }

    return {
        CARDS,
        PENALTY,
        seats: { min: 2, max: 6 },
        start,
        play,
        result,
        view: (state) => ({ ...state, deck: state.deck.length }),
        canAct: ({ out }, seat) => out[seat] === false,
        drop: (state, seat) => ({ ...state, out: state.out.map((isOut, i) => isOut || i === seat) }),
        featuresOf,
        misfits,
        isTrio,
        findTrios,
    };
})();
