// The rules of Yacht Dice, used by both the page and the online rooms.
// server/src/games.js says what each function is for.
globalThis.YachtDiceRules = (() => {
    'use strict';

    const DICE = 5;
    const ROLLS = 3;
    const BONUS = 35;
    const BONUS_AT = 63;
    // A byte below this divides evenly between the six sides.
    const FAIR_BYTES = 252;

    const sum = (list) => list.reduce((total, value) => total + value, 0);
    const countOf = (dice, face) => dice.filter((die) => die === face).length;
    const mostAlike = (dice) => Math.max(...dice.map((die) => countOf(dice, die)));
    const isFullHouse = (dice) => mostAlike(dice) === 3 && new Set(dice).size === 2;

    // Whether the dice have this many numbers in a row.
    const hasRun = (dice, length) => dice.some((first) => (
        Array.from({ length }, (_, i) => first + i).every((face) => dice.includes(face))
    ));

    // The upper boxes come first, one for each face.
    const UPPER = 6;
    const BOXES = [
        ...['Ones', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes'].map((name, i) => ({
            name, score: (dice) => countOf(dice, i + 1) * (i + 1),
        })),
        { name: 'Choice', score: sum },
        { name: '4 Alike', score: (dice) => (mostAlike(dice) >= 4 ? sum(dice) : 0) },
        { name: 'Full House', score: (dice) => (isFullHouse(dice) ? sum(dice) : 0) },
        { name: '4 in a Row', score: (dice) => (hasRun(dice, 4) ? 15 : 0) },
        { name: '5 in a Row', score: (dice) => (hasRun(dice, 5) ? 30 : 0) },
        { name: 'Yacht', score: (dice) => (mostAlike(dice) === 5 ? 50 : 0) },
    ];

    function rollDie() {
        const byte = new Uint8Array(1);
        do {
            crypto.getRandomValues(byte);
        } while (byte[0] >= FAIR_BYTES);
        return (byte[0] % 6) + 1;
    }

    // ----- Scores -----

    // A sheet has a score for each box, or null while it is open.
    function totals(sheet) {
        const upper = sum(sheet.slice(0, UPPER));
        const bonus = upper >= BONUS_AT ? BONUS : 0;
        return { upper, bonus, total: sum(sheet) + bonus };
    }

    const isPlaying = (state, seat) => !state.left[seat] && state.sheets[seat].includes(null);

    // ----- Playing -----

    // rolls is how many times the dice have been rolled this turn. kept is which
    // ones were kept for the last of those.
    const NEW_TURN = {
        rolls: 0, dice: null, kept: Array(DICE).fill(false),
    };

    function start(starter, count) {
        return {
            ...NEW_TURN,
            turn: starter,
            sheets: Array.from({ length: count }, () => Array(BOXES.length).fill(null)),
            left: Array(count).fill(false),
            // The box filled last: { seat, box, score }.
            last: null,
        };
    }

    // Goes to the next player who still has a box to fill.
    function nextTurn(state) {
        const count = state.sheets.length;
        let { turn } = state;
        for (let i = 0; i < count; i++) {
            turn = (turn + 1) % count;
            if (isPlaying(state, turn)) {
                break;
            }
        }
        return { ...state, ...NEW_TURN, turn };
    }

    // A move is { keep, rolls } to roll the dice that aren't kept, or { box }.
    // rolls is how many there have been, so that pressing twice only rolls once.
    function play(state, seat, move) {
        if (result(state) || seat !== state.turn || !move || typeof move !== 'object') {
            return null;
        }
        return Object.hasOwn(move, 'keep') ? roll(state, move) : fill(state, seat, move.box);
    }

    function roll(state, { keep, rolls }) {
        if (rolls !== state.rolls || rolls >= ROLLS || !Array.isArray(keep)
            || keep.length !== DICE || !keep.every((value) => typeof value === 'boolean')
            || !keep.includes(false) || (!state.dice && keep.includes(true))) {
            return null;
        }
        return {
            ...state,
            rolls: rolls + 1,
            kept: [...keep],
            dice: keep.map((isKept, i) => (isKept ? state.dice[i] : rollDie())),
        };
    }

    function fill(state, seat, box) {
        if (!state.dice || !Number.isInteger(box) || state.sheets[seat][box] !== null) {
            return null;
        }
        const score = BOXES[box].score(state.dice);
        const sheets = state.sheets.map((sheet, i) => (
            i === seat ? sheet.map((old, j) => (j === box ? score : old)) : sheet
        ));
        return nextTurn({ ...state, sheets, last: { seat, box, score } });
    }

    function drop(state, seat) {
        const next = { ...state, left: state.left.map((gone, i) => gone || i === seat) };
        return state.turn === seat ? nextTurn(next) : next;
    }

    function result(state) {
        if (state.sheets.some((_, seat) => isPlaying(state, seat))) {
            return null;
        }
        const scores = state.sheets.map((sheet, seat) => (
            state.left[seat] ? -1 : totals(sheet).total
        ));
        const best = Math.max(...scores);
        return {
            winners: scores.flatMap((score, seat) => (score === best && best >= 0 ? [seat] : [])),
            reason: `The best score is ${best}.`,
        };
    }

    // Nothing is hidden in this game.
    const view = (state) => state;

    return {
        seats: { min: 2, max: 6 },
        start,
        play,
        drop,
        result,
        view,
        totals,
        BOXES,
        UPPER,
        DICE,
        ROLLS,
        BONUS,
        BONUS_AT,
    };
})();
