// The rules of Crazy Eights, used by both the page and the online rooms.
//
// Cards are numbers. 0 to 51 are one deck, 52 to 103 the same cards in a second
// deck. A game is as many rounds as it takes for someone to reach TARGET points.
globalThis.CrazyEightsRules = (() => {
    'use strict';

    const TARGET = 100;
    const MOST_DRAWS = 3;
    const EIGHT = 8;
    // With more players than this there are two decks.
    const ONE_DECK_PLAYERS = 4;
    const EIGHT_POINTS = 50;
    const FACE_POINTS = 10;

    const suitOf = (card) => Math.floor((card % 52) / 13);
    const rankOf = (card) => (card % 13) + 1;
    const isEight = (card) => rankOf(card) === EIGHT;
    const isSuit = (value) => Number.isInteger(value) && value >= 0 && value < 4;

    const pointsOf = (card) => (isEight(card) ? EIGHT_POINTS : Math.min(rankOf(card), FACE_POINTS));
    const countPoints = (cards) => cards.reduce((sum, card) => sum + pointsOf(card), 0);

    const replace = (list, seat, value) => list.map((old, i) => (i === seat ? value : old));

    // ----- Shuffling -----

    // A whole number below limit, each just as likely.
    function randomBelow(limit) {
        const fair = Math.floor(2 ** 32 / limit) * limit;
        const value = new Uint32Array(1);
        do {
            crypto.getRandomValues(value);
        } while (value[0] >= fair);
        return value[0] % limit;
    }

    function shuffle(cards) {
        const deck = [...cards];
        for (let i = deck.length - 1; i > 0; i--) {
            const j = randomBelow(i + 1);
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        return deck;
    }

    // ----- Rounds -----

    // hands     the cards of each seat
    // stock     the cards to draw, taken from the end
    // discard   the cards played, the last one on top
    // suit      the suit to match, which an eight can change
    // drawn     how many cards the player to move has drawn this turn
    // passes    how many players in a row have passed
    // did       what each seat did on its last turn: { drew, card, suit, passed }
    // out       who has left for good
    // end       null until the round is over, then { winner, points, isBlocked }
    // ready     who has finished looking at the end of the round
    function deal(state, turn) {
        const { count, out } = state;
        const players = out.filter((isOut) => !isOut).length;
        const size = players === 2 ? 7 : 5;
        const deck = shuffle(Array.from({ length: count > ONE_DECK_PLAYERS ? 104 : 52 }, (_, i) => i));
        const hands = out.map((isOut) => (isOut ? [] : deck.splice(-size)));
        // An eight can't be the first card.
        const first = deck.splice(deck.findLastIndex((card) => !isEight(card)), 1);
        return {
            ...state,
            turn,
            round: state.round + 1,
            hands,
            stock: deck,
            discard: first,
            suit: suitOf(first[0]),
            drawn: 0,
            passes: 0,
            did: Array(count).fill(null),
            end: null,
            ready: Array(count).fill(false),
        };
    }

    function start(starter, count) {
        return deal({
            count, starter, round: 0, scores: Array(count).fill(0), out: Array(count).fill(false),
        }, starter);
    }

    function nextSeat({ count, out }, seat) {
        let next = seat;
        do {
            next = (next + 1) % count;
        } while (out[next] && next !== seat);
        return next;
    }

    const staying = ({ out }) => out.map((_, seat) => seat).filter((seat) => !out[seat]);

    // ----- Playing -----

    // These work on views too, where hidden cards are null.
    const canAct = (state, seat) => !state.out[seat]
        && (state.end ? !state.ready[seat] : state.turn === seat);

    function canPlay({ discard, suit }, card) {
        return isEight(card) || suitOf(card) === suit || rankOf(card) === rankOf(discard.at(-1));
    }

    const hasPlay = (state, seat) => state.hands[seat].some((card) => canPlay(state, card));

    // Cards are left if the ones already played can be shuffled.
    const hasStock = ({ stock, discard }) => stock.length > 0 || discard.length > 1;

    const canDraw = (state, seat) => !hasPlay(state, seat) && state.drawn < MOST_DRAWS
        && hasStock(state);
    const canPass = (state, seat) => !hasPlay(state, seat) && !canDraw(state, seat);

    // A move is { card } or { card, suit } for an eight, 'draw', 'pass', or 'next'
    // at the end of a round. Returns the next state, or null if it isn't allowed.
    function play(state, seat, move) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= state.count
            || !canAct(state, seat) || result(state)) {
            return null;
        }
        if (state.end) {
            return move === 'next' ? goOn({ ...state, ready: replace(state.ready, seat, true) }) : null;
        }
        if (move === 'draw') {
            return canDraw(state, seat) ? draw(state, seat) : null;
        }
        if (move === 'pass') {
            return canPass(state, seat) ? pass(state, seat) : null;
        }
        return playCard(state, seat, move);
    }

    const goOn = (state) => (staying(state).every((seat) => state.ready[seat])
        ? deal(state, nextSeat(state, (state.starter + state.round - 1) % state.count)) : state);

    // What this seat has done so far this turn.
    const doing = (state) => ({
        drew: state.drawn, card: null, suit: null, passed: false,
    });

    function draw(state, seat) {
        let { stock, discard } = state;
        if (!stock.length) {
            stock = shuffle(discard.slice(0, -1));
            discard = discard.slice(-1);
        }
        const next = { ...state, stock: stock.slice(0, -1), discard, drawn: state.drawn + 1 };
        next.hands = replace(state.hands, seat, [...state.hands[seat], stock.at(-1)]);
        next.did = replace(state.did, seat, doing(next));
        return next;
    }

    function pass(state, seat) {
        const next = {
            ...state,
            turn: nextSeat(state, seat),
            drawn: 0,
            passes: state.passes + 1,
            did: replace(state.did, seat, { ...doing(state), passed: true }),
        };
        // Nobody can do anything if a pass goes all the way round with no cards left.
        return next.passes >= staying(state).length && !hasStock(state) ? endBlocked(next) : next;
    }

    function playCard(state, seat, move) {
        const card = move?.card;
        if (!state.hands[seat].includes(card) || !canPlay(state, card)
            || (isEight(card) && !isSuit(move.suit))) {
            return null;
        }
        const suit = isEight(card) ? move.suit : suitOf(card);
        const hand = state.hands[seat].filter((other) => other !== card);
        const next = {
            ...state,
            hands: replace(state.hands, seat, hand),
            discard: [...state.discard, card],
            suit,
            turn: nextSeat(state, seat),
            drawn: 0,
            passes: 0,
            did: replace(state.did, seat, { ...doing(state), card, suit }),
        };
        return hand.length ? next : endRound(next, seat, false);
    }

    // The winner scores what the others are left holding, less their own.
    function endRound(state, winner, isBlocked) {
        const all = countPoints(state.hands.flat());
        const points = winner === null ? 0 : all - 2 * countPoints(state.hands[winner]);
        return {
            ...state,
            end: { winner, points: Math.max(0, points), isBlocked },
            scores: state.scores.map((score, seat) => (
                seat === winner ? score + Math.max(0, points) : score)),
        };
    }

    // The lowest hand wins, or nobody if there is a tie.
    function endBlocked(state) {
        const seats = staying(state);
        const totals = seats.map((seat) => countPoints(state.hands[seat]));
        const best = Math.min(...totals);
        const lowest = seats.filter((_, i) => totals[i] === best);
        return endRound(state, lowest.length === 1 ? lowest[0] : null, true);
    }

    // ----- Ending -----

    function result(state) {
        const seats = staying(state);
        if (seats.length < 2) {
            return { winners: seats, reason: 'Everyone else left.' };
        }
        const winner = state.scores.findIndex((score, seat) => !state.out[seat] && score >= TARGET);
        return winner < 0 ? null : { winners: [winner], reason: `Reached ${TARGET} points.` };
    }

    // The cards of someone who leaves go under the stock.
    function drop(state, seat) {
        if (state.out[seat]) {
            return state;
        }
        const next = { ...state, out: replace(state.out, seat, true) };
        if (state.end) {
            return result(next) ? next : goOn(next);
        }
        next.stock = [...shuffle(state.hands[seat]), ...state.stock];
        next.hands = replace(state.hands, seat, []);
        next.passes = 0;
        if (state.turn === seat) {
            next.turn = nextSeat(next, seat);
            next.drawn = 0;
        }
        return next;
    }

    // What a seat is allowed to see. Everyone's cards are shown when a round ends.
    //   hands     null for the cards of others
    //   sizes     how many cards each seat has
    //   stock     only how many cards are left to draw
    //   discard   only the top card
    //   canRefill whether an empty stock could be filled again
    function view(state, seat, isOver) {
        const isShown = isOver || Boolean(state.end);
        return {
            ...state,
            hands: state.hands.map((hand, owner) => (isShown || owner === seat ? hand : null)),
            sizes: state.hands.map((hand) => hand.length),
            stock: state.stock.length,
            discard: state.discard.slice(-1),
            canRefill: state.discard.length > 1,
        };
    }

    // The same questions as above, asked of a view by its own seat.
    const viewCanDraw = (seen, seat) => !hasPlay(seen, seat) && seen.drawn < MOST_DRAWS
        && (seen.stock > 0 || seen.canRefill);

    return {
        seats: { min: 2, max: 6 },
        start, play, result, view, canAct, drop,
        TARGET, MOST_DRAWS, suitOf, rankOf, isEight, canPlay, hasPlay, viewCanDraw,
        pointsOf, countPoints,
    };
})();
