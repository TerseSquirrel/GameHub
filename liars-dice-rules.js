// The rules of Liar's Dice, used by both the page and the online rooms.
//
// Everyone rolls their dice in secret. Players take turns to bid how many dice
// of one face there are among everyone, each bid higher than the last, until
// someone calls. Then all the dice are shown, and the bidder or the caller loses
// a die. Ones are wild, so they count as every face and can't be bid on.
globalThis.LiarsDiceRules = (() => {
    'use strict';

    const DICE = 5;
    const WILD = 1;
    const LOWEST_FACE = 2;
    const HIGHEST_FACE = 6;
    // A byte below this divides evenly between the six sides.
    const FAIR_BYTES = 252;

    function rollDie() {
        const byte = new Uint8Array(1);
        do {
            crypto.getRandomValues(byte);
        } while (byte[0] >= FAIR_BYTES);
        return (byte[0] % 6) + 1;
    }

    const replace = (list, seat, value) => list.map((old, i) => (i === seat ? value : old));

    // ----- Rounds -----

    // left    how many dice each seat has
    // out     who has left for good
    // dice    what each seat rolled this round
    // bids    every bid this round: { seat, count, face }
    // reveal  null until someone calls, then { caller, bidder, count, face,
    //         actual, loser }
    // ready   who has finished looking at the dice
    // leaver  who left and made everyone roll again, or null
    function roll(state, turn, leaver = null) {
        return {
            ...state,
            turn,
            round: state.round + 1,
            dice: state.left.map((left) => Array.from({ length: left }, rollDie)),
            bids: [],
            reveal: null,
            ready: Array(state.count).fill(false),
            leaver,
        };
    }

    function start(starter, count) {
        return roll({
            count, starter, round: 0, left: Array(count).fill(DICE), out: Array(count).fill(false),
        }, starter);
    }

    const playing = ({ left }) => left.map((_, seat) => seat).filter((seat) => left[seat] > 0);

    // The first seat from this one on that still has dice.
    function seatFrom({ count, left }, seat) {
        let next = seat % count;
        for (let i = 0; i < count && !left[next]; i++) {
            next = (next + 1) % count;
        }
        return next;
    }

    // ----- Playing -----

    // These work on views too.
    const canAct = (state, seat) => state.left[seat] > 0
        && (state.reveal ? !state.ready[seat] : state.turn === seat);

    const totalDice = ({ left }) => left.reduce((sum, count) => sum + count, 0);

    // The least that can be bid on a face, which may be more dice than there are.
    function leastBid({ bids }, face) {
        const last = bids.at(-1);
        return !last ? 1 : last.count + (face > last.face ? 0 : 1);
    }

    function isBid(state, move) {
        const { count, face } = move ?? {};
        return Number.isInteger(face) && face >= LOWEST_FACE && face <= HIGHEST_FACE
            && Number.isInteger(count) && count >= leastBid(state, face) && count <= totalDice(state);
    }

    // A move is a bid as { count, face }, 'call', or 'next' once the dice have been
    // shown. Returns the next state, or null if the move isn't allowed.
    function play(state, seat, move) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= state.count
            || !canAct(state, seat) || result(state)) {
            return null;
        }
        if (state.reveal) {
            return move === 'next' ? goOn({ ...state, ready: replace(state.ready, seat, true) }) : null;
        }
        if (move === 'call') {
            return state.bids.length ? call(state, seat) : null;
        }
        return !isBid(state, move) ? null : {
            ...state,
            bids: [...state.bids, { seat, count: move.count, face: move.face }],
            turn: seatFrom(state, seat + 1),
        };
    }

    const matches = (die, face) => die === face || die === WILD;

    function call(state, caller) {
        const { seat: bidder, count, face } = state.bids.at(-1);
        const actual = state.dice.flat().filter((die) => matches(die, face)).length;
        const loser = actual >= count ? caller : bidder;
        return {
            ...state,
            left: replace(state.left, loser, state.left[loser] - 1),
            reveal: {
                caller, bidder, count, face, actual, loser,
            },
        };
    }

    // The loser starts the next round, or whoever is after them if they are out.
    const goOn = (state) => (playing(state).every((seat) => state.ready[seat])
        ? roll(state, seatFrom(state, state.reveal.loser)) : state);

    // ----- Ending -----

    function result(state) {
        const seats = playing(state);
        return seats.length > 1 ? null : { winners: seats, reason: 'Nobody else has any dice.' };
    }

    // Everyone rolls again if someone leaves while bidding, as there are fewer dice.
    function drop(state, seat) {
        if (state.out[seat]) {
            return state;
        }
        const hadDice = state.left[seat] > 0;
        const next = {
            ...state, out: replace(state.out, seat, true), left: replace(state.left, seat, 0),
        };
        if (!hadDice || result(next)) {
            return next;
        }
        return state.reveal ? goOn(next) : roll(next, seatFrom(next, state.turn), seat);
    }

    // What a seat is allowed to see. Other people's dice are null until a call.
    function view(state, seat, isOver) {
        const isShown = isOver || Boolean(state.reveal);
        return {
            ...state,
            dice: state.dice.map((dice, owner) => (isShown || owner === seat ? dice : null)),
        };
    }

    return {
        seats: { min: 2, max: 6 },
        start, play, result, view, canAct, drop,
        DICE, WILD, LOWEST_FACE, HIGHEST_FACE, matches, leastBid, totalDice, isBid,
    };
})();
