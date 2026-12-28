// The computer players of Yacht Dice.
const YachtDiceComputer = (() => {
    'use strict';

    const {
        BOXES, UPPER, DICE, ROLLS, BONUS, BONUS_AT, totals,
    } = globalThis.YachtDiceRules;
    const FACES = [1, 2, 3, 4, 5, 6];

    // ----- Every set of dice -----

    // SETS holds each way to have up to five dice, smallest first and in order.
    // ADDED[i] is where SETS[i] is once each face is added to it.
    const SETS = [[]];
    const INDEX = new Map([['', 0]]);
    const indexOf = (dice) => INDEX.get([...dice].sort().join(''));

    for (let i = 0; SETS[i].length < DICE; i++) {
        for (let face = SETS[i].at(-1) || 1; face <= 6; face++) {
            INDEX.set([...SETS[i], face].join(''), SETS.length);
            SETS.push([...SETS[i], face]);
        }
    }
    const FIRST_FULL = SETS.findIndex((dice) => dice.length === DICE);
    const ADDED = SETS.slice(0, FIRST_FULL)
        .map((dice) => FACES.map((face) => indexOf([...dice, face])));

    // Every choice of dice to keep out of five.
    const KEEPS = Array.from({ length: 2 ** DICE }, (_, bits) => (
        Array.from({ length: DICE }, (__, i) => Boolean(bits & (1 << i)))
    ));
    const keptFrom = (dice, keep) => dice.filter((_, i) => keep[i]);
    const KEPT = SETS.slice(FIRST_FULL).map((dice) => (
        [...new Set(KEEPS.map((keep) => indexOf(keptFrom(dice, keep))))]
    ));

    // ----- Careful play -----

    // What each box is likely to be worth later, so good ones aren't wasted.
    const WORTH = [1.5, 6, 10.5, 14.5, 18.5, 22.5, 23.5, 9.5, 14.5, 12, 12.5, 6];
    // How much of the bonus three alike in an upper box is worth for each pip.
    const BONUS_SHARE = BONUS / BONUS_AT;

    // How good each box is for a full set of dice.
    function rateBoxes(sheet, dice) {
        const { upper } = totals(sheet);
        return BOXES.map(({ score }, box) => {
            if (sheet[box] !== null) {
                return -Infinity;
            }
            const points = score(dice);
            const isUpper = box < UPPER && upper < BONUS_AT;
            const towards = isUpper ? Math.min(points, BONUS_AT - upper) * BONUS_SHARE : 0;
            return points + towards - WORTH[box];
        });
    }

    // What each set of dice is worth on average, if the rest are rolled once and
    // the full sets are worth these values.
    function average(values) {
        const all = [...Array(FIRST_FULL).fill(0), ...values];
        for (let i = FIRST_FULL - 1; i >= 0; i--) {
            all[i] = ADDED[i].reduce((total, next) => total + all[next], 0) / 6;
        }
        return all;
    }

    function chooseCarefully({ dice, rolls }, sheet) {
        const ratings = rateBoxes(sheet, dice);
        if (rolls < ROLLS) {
            let values = average(SETS.slice(FIRST_FULL)
                .map((set) => Math.max(...rateBoxes(sheet, set))));
            if (rolls === ROLLS - 2) {
                values = average(KEPT.map((kept) => Math.max(...kept.map((i) => values[i]))));
            }
            const keeps = KEEPS.map((keep) => values[indexOf(keptFrom(dice, keep))]);
            const best = keeps.indexOf(Math.max(...keeps));
            if (KEEPS[best].includes(false)) {
                return { keep: KEEPS[best], rolls };
            }
        }
        return { box: ratings.indexOf(Math.max(...ratings)) };
    }

    // ----- Easy play -----

    // Goes for as many alike as it can, then takes the most points it sees.
    function chooseSimply({ dice, rolls }, sheet) {
        const scores = BOXES.map(({ score }, box) => (sheet[box] === null ? score(dice) : -1));
        const best = Math.max(...scores);
        const countOf = (face) => dice.filter((die) => die === face).length;
        const isGood = scores.some((score, box) => score > 0 && box > UPPER);
        if (rolls === ROLLS || isGood || new Set(dice).size === 1) {
            return { box: scores.indexOf(best) };
        }
        const face = dice.reduce((a, b) => (countOf(b) > countOf(a) ? b : a));
        return { keep: dice.map((die) => die === face), rolls };
    }

    function chooseMove(view, seat, level) {
        if (!view.dice) {
            return { keep: Array(DICE).fill(false), rolls: 0 };
        }
        return (level === 'easy' ? chooseSimply : chooseCarefully)(view, view.sheets[seat]);
    }

    return { chooseMove, WORTH };
})();
