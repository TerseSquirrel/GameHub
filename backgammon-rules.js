// The rules of Backgammon, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. The opening roll decides who starts.
//
// Places are counted by how far a player's checkers still have to go: 1 to 24
// for the points, BAR for checkers that were hit, and OFF for those taken off.
// Both players count this way, so one's place 1 is the other's 24.
globalThis.BackgammonRules = (() => {
    'use strict';

    const CHECKERS = 15;
    const BAR = 25;
    const OFF = 0;
    const HOME = 6;
    // How many checkers each player starts with, by place.
    const SETUP = { 24: 2, 13: 5, 8: 3, 6: 5 };
    // A byte below this divides evenly between the six sides.
    const FAIR_BYTES = 252;

    // ----- Dice -----

    function rollDie() {
        const byte = new Uint8Array(1);
        do {
            crypto.getRandomValues(byte);
        } while (byte[0] >= FAIR_BYTES);
        return (byte[0] % 6) + 1;
    }

    const rollDice = () => [rollDie(), rollDie()];

    // Doubles are played four times.
    const diceToPlay = ([a, b]) => (a === b ? [a, a, a, a] : [a, b]);

    // ----- Board -----

    // sides[seat][place] is how many checkers that seat has there.
    function start() {
        const side = Array(BAR + 1).fill(0);
        for (const [place, count] of Object.entries(SETUP)) {
            side[place] = count;
        }
        // Each player rolls one die, again if they match. The higher one starts
        // and plays both.
        let dice;
        do {
            dice = rollDice();
        } while (dice[0] === dice[1]);
        return {
            sides: [side, [...side]],
            turn: dice[0] > dice[1] ? 0 : 1,
            dice,
            // How many turns have been played, and the latest one.
            turns: 0,
            last: null,
        };
    }

    function furthest(side) {
        let place = BAR;
        while (place > OFF && !side[place]) {
            place--;
        }
        return place;
    }

    // Moves one checker. Returns the new sides, or null if it isn't allowed.
    function step(sides, seat, from, die) {
        const mine = sides[seat];
        if (!mine[from] || from === OFF || (mine[BAR] && from !== BAR)) {
            return null;
        }
        const to = Math.max(OFF, from - die);
        const next = [[...sides[0]], [...sides[1]]];
        if (to === OFF) {
            // Everyone must be home, and a die that is too big only takes off
            // the furthest checker.
            const far = furthest(mine);
            if (far > HOME || (die > from && from !== far)) {
                return null;
            }
        } else {
            const theirs = next[1 - seat];
            const across = BAR - to;
            if (theirs[across] > 1) {
                return null;
            }
            theirs[BAR] += theirs[across];
            theirs[across] = 0;
        }
        next[seat][from]--;
        next[seat][to]++;
        return next;
    }

    // ----- Turns -----

    const without = (dice, die) => dice.filter((other, i) => i !== dice.indexOf(die));

    // Every step that could be next, as { from, die, sides }.
    function allSteps(sides, seat, dice) {
        const steps = [];
        for (const die of new Set(dice)) {
            for (let from = BAR; from > OFF; from--) {
                const next = step(sides, seat, from, die);
                if (next) {
                    steps.push({ from, die, sides: next });
                }
            }
        }
        return steps;
    }

    // The most dice that can be played.
    function mostDice(sides, seat, dice) {
        let most = 0;
        for (const next of allSteps(sides, seat, dice)) {
            most = Math.max(most, 1 + mostDice(next.sides, seat, without(dice, next.die)));
            if (most === dice.length) {
                break;
            }
        }
        return most;
    }

    // The steps allowed next, given the dice left to play. As many dice as
    // possible must be played, and the higher one if only one can be.
    function options(sides, seat, dice) {
        const most = mostDice(sides, seat, dice);
        const steps = allSteps(sides, seat, dice).filter((next) => most
            === 1 + mostDice(next.sides, seat, without(dice, next.die)));
        if (most === 1) {
            const highest = Math.max(...steps.map(({ die }) => die));
            return steps.filter(({ die }) => die === highest);
        }
        return steps;
    }

    // move is a whole turn: a list of [place, die], which is empty when nothing
    // can be played. Returns the next state, or null if it isn't allowed.
    function play(state, seat, move) {
        if (seat !== state.turn || !Array.isArray(move) || result(state)) {
            return null;
        }
        let { sides } = state;
        let dice = diceToPlay(state.dice);
        if (move.length > dice.length) {
            return null;
        }
        for (const item of move) {
            if (!Array.isArray(item) || item.length !== 2) {
                return null;
            }
            const found = options(sides, seat, dice)
                .find(({ from, die }) => from === item[0] && die === item[1]);
            if (!found) {
                return null;
            }
            sides = found.sides;
            dice = without(dice, found.die);
        }
        if (options(sides, seat, dice).length) {
            return null;
        }
        return {
            sides,
            turn: 1 - seat,
            dice: rollDice(),
            turns: state.turns + 1,
            last: { seat, dice: state.dice, move: move.map(([from, die]) => [from, die]) },
        };
    }

    // ----- Ending -----

    // Winning before the other player takes any off is worth more.
    function result({ sides }) {
        const winner = sides.findIndex((side) => side[OFF] === CHECKERS);
        if (winner < 0) {
            return null;
        }
        const loser = sides[1 - winner];
        if (loser[OFF]) {
            return { winner, points: 1, reason: 'All 15 checkers are off.' };
        }
        return furthest(loser) > BAR - 1 - HOME
            ? { winner, points: 3, reason: 'A backgammon, for 3 points.' }
            : { winner, points: 2, reason: 'A gammon, for 2 points.' };
    }

    // What a seat is allowed to see. Nothing is hidden in this game.
    function view(state) {
        return state;
    }

    return {
        CHECKERS, BAR, OFF, HOME, start, play, result, view, step, options, diceToPlay, without,
    };
})();
