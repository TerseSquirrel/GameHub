// The rules of Poker, used by both the page and the online rooms: no limit Texas
// hold'em, played hand after hand until one player has all the chips. The chips
// are only for play.
//
// Cards are numbers from 0 to 51: a suit times 13, plus 0 for the ace up to 12
// for the king.
globalThis.PokerRules = (() => {
    'use strict';

    const START_CHIPS = 1000;
    // The big blind of each level. After the last it doubles every level.
    const BIG_BLINDS = [20, 30, 50, 100, 150, 200, 300, 400, 600, 1000];
    const HANDS_PER_LEVEL = 5;
    const HOLE_CARDS = 2;
    // How many cards are on the board in each round of betting.
    const BOARD_SIZES = [0, 3, 4, 5];
    const RIVER = 3;

    const replace = (list, seat, value) => list.map((old, i) => (i === seat ? value : old));
    const sum = (list) => list.reduce((total, value) => total + value, 0);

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

    function shuffledDeck() {
        const deck = Array.from({ length: 52 }, (_, i) => i);
        for (let i = deck.length - 1; i > 0; i--) {
            const j = randomBelow(i + 1);
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        return deck;
    }

    // ----- Ranking hands -----

    const HAND_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush',
        'Full house', 'Four of a kind', 'Straight flush'];
    const ACE = 14;

    const suitOf = (card) => Math.floor(card / 13);
    // 2 to 14, with aces high.
    const rankOf = (card) => (card % 13 === 0 ? ACE : (card % 13) + 1);

    // The top of the best straight in a set of ranks, or 0. Each rank is a bit,
    // and an ace also counts as 1.
    function straightTop(ranks) {
        const bits = ranks | ((ranks >> ACE) & 1) << 1;
        for (let top = ACE; top >= 5; top--) {
            const run = 0b11111 << (top - 4);
            if ((bits & run) === run) {
                return top;
            }
        }
        return 0;
    }

    // Packs a kind of hand and up to five ranks into one number to compare.
    const pack = (kind, a = 0, b = 0, c = 0, d = 0, e = 0) => (
        kind * 2 ** 20 + (a << 16) + (b << 12) + (c << 8) + (d << 4) + e);

    // The value of the best five of five to seven cards. Higher is better, and
    // hands that tie are equal.
    function rankHand(cards) {
        const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        const suitCounts = [0, 0, 0, 0];
        const suitRanks = [0, 0, 0, 0];
        let ranks = 0;
        for (const card of cards) {
            const rank = rankOf(card);
            const suit = suitOf(card);
            counts[rank]++;
            suitCounts[suit]++;
            suitRanks[suit] |= 1 << rank;
            ranks |= 1 << rank;
        }
        const flushSuit = suitCounts.findIndex((count) => count >= 5);
        if (flushSuit >= 0) {
            const top = straightTop(suitRanks[flushSuit]);
            if (top) {
                return pack(8, top);
            }
        }
        // The two highest ranks of each count, and the single cards in order.
        let four = 0;
        let three = 0;
        let nextThree = 0;
        let pair = 0;
        let nextPair = 0;
        const rest = [];
        for (let rank = ACE; rank >= 2; rank--) {
            const count = counts[rank];
            if (count === 4) {
                four = rank;
            } else if (count === 3) {
                if (three) {
                    nextThree = nextThree || rank;
                } else {
                    three = rank;
                }
            } else if (count === 2 && !nextPair) {
                if (pair) {
                    nextPair = rank;
                } else {
                    pair = rank;
                }
            }
        }
        const kickers = (many, ...used) => {
            for (let rank = ACE; rank >= 2 && rest.length < many; rank--) {
                if (counts[rank] && !used.includes(rank)) {
                    rest.push(rank);
                }
            }
            return rest;
        };
        if (four) {
            return pack(7, four, ...kickers(1, four));
        }
        if (three && (pair || nextThree)) {
            return pack(6, three, Math.max(pair, nextThree));
        }
        if (flushSuit >= 0) {
            const inSuit = [];
            for (let rank = ACE; inSuit.length < 5; rank--) {
                if (suitRanks[flushSuit] & (1 << rank)) {
                    inSuit.push(rank);
                }
            }
            return pack(5, ...inSuit);
        }
        const top = straightTop(ranks);
        if (top) {
            return pack(4, top);
        }
        if (three) {
            return pack(3, three, ...kickers(2, three));
        }
        if (nextPair) {
            return pack(2, pair, nextPair, ...kickers(1, pair, nextPair));
        }
        return pair ? pack(1, pair, ...kickers(3, pair)) : pack(0, ...kickers(5));
    }

    const kindOf = (value) => Math.floor(value / 2 ** 20);

    // The five cards that make the value above.
    function bestFive(cards) {
        const value = rankHand(cards);
        const search = (picked, from) => {
            if (picked.length === 5) {
                return rankHand(picked) === value ? picked : null;
            }
            for (let i = from; i < cards.length; i++) {
                const found = search([...picked, cards[i]], i + 1);
                if (found) {
                    return found;
                }
            }
            return null;
        };
        return search([], 0);
    }

    // ----- Starting a hand -----

    function blindsFor(hand) {
        const level = Math.floor((hand - 1) / HANDS_PER_LEVEL);
        const last = BIG_BLINDS.length - 1;
        const big = BIG_BLINDS[Math.min(level, last)] * 2 ** Math.max(0, level - last);
        return { small: big / 2, big };
    }

    // The next seat after this one that passes the test, going round once.
    function seatAfter(count, seat, test) {
        for (let i = 1; i <= count; i++) {
            if (test((seat + i) % count)) {
                return (seat + i) % count;
            }
        }
        return -1;
    }

    // Everything about one hand is set here.
    //
    // chips    what each seat has left, not counting what is in the pot
    // gone     who has left for good
    // removed  chips taken out of play by people leaving
    // folded   who is not in this hand, or no longer
    // bets     what each seat has put in during this round of betting
    // paid     what each seat has put in during the whole hand
    // level    what has to be matched, and minRaise how much more a raise must be
    // acted    the level when each seat last acted this round, or null
    // raiser   who bet or raised last this round, or null
    // did      what each seat did last: { type, amount, isAllIn, street }
    // refund   what came back because nobody called it: { seat, amount }, or null
    // end      null until the hand is over, then { pots, won, shown }
    // ready    who has finished looking at the end of the hand
    function deal(state) {
        const { count, chips } = state;
        const isIn = (seat) => chips[seat] > 0;
        const players = chips.filter((amount) => amount > 0).length;
        const hand = state.hand + 1;
        const { small, big } = blindsFor(hand);
        let button = hand === 1 ? state.starter : seatAfter(count, state.button, isIn);
        // With two players the button is the small blind.
        const smallAfter = (seat) => (players === 2 ? seat : seatAfter(count, seat, isIn));
        // Nobody is the big blind twice in a row once two are left.
        if (players === 2 && seatAfter(count, button, isIn) === state.bigSeat) {
            button = state.bigSeat;
        }
        const smallSeat = smallAfter(button);
        const bigSeat = seatAfter(count, smallSeat, isIn);
        const deck = shuffledDeck();
        let next = {
            ...state,
            hand,
            button,
            bigSeat,
            cards: chips.map((amount) => (amount > 0 ? deck.splice(-HOLE_CARDS) : [])),
            deck,
            board: [],
            street: 0,
            folded: chips.map((amount) => amount === 0),
            bets: Array(count).fill(0),
            paid: Array(count).fill(0),
            level: big,
            minRaise: big,
            acted: Array(count).fill(null),
            raiser: null,
            did: Array(count).fill(null),
            refund: null,
            end: null,
            ready: Array(count).fill(false),
        };
        next = putIn(next, smallSeat, small, 'blind');
        next = putIn(next, bigSeat, big, 'blind');
        return goOn(next, (bigSeat + 1) % count);
    }

    function start(starter, count) {
        return deal({
            count,
            starter,
            hand: 0,
            button: starter,
            bigSeat: -1,
            chips: Array(count).fill(START_CHIPS),
            gone: Array(count).fill(false),
            removed: 0,
        });
    }

    // Moves chips into the pot, up to all that seat has.
    function putIn(state, seat, amount, type) {
        const added = Math.min(amount, state.chips[seat]);
        const left = state.chips[seat] - added;
        const bet = state.bets[seat] + added;
        return {
            ...state,
            chips: replace(state.chips, seat, left),
            bets: replace(state.bets, seat, bet),
            paid: replace(state.paid, seat, state.paid[seat] + added),
            did: replace(state.did, seat, {
                type, amount: type === 'call' ? added : bet, isAllIn: left === 0, street: state.street,
            }),
        };
    }

    // ----- Who can do what -----
    // These work on views too.

    const canAct = (state, seat) => (state.end
        ? state.chips[seat] > 0 && !state.ready[seat] : state.turn === seat);

    const seatsWhere = ({ count }, test) => Array.from({ length: count }, (_, seat) => seat).filter(test);
    const liveSeats = (state) => seatsWhere(state, (seat) => !state.folded[seat]);
    // Whether anyone else still has chips to bet with.
    const hasRival = (state, seat) => liveSeats(state)
        .some((other) => other !== seat && state.chips[other] > 0);

    // What a seat has to match. If everyone else is all in, that is only what they
    // really put in.
    const toMatch = (state, seat) => (hasRival(state, seat) ? state.level
        : Math.max(0, ...liveSeats(state).filter((other) => other !== seat)
            .map((other) => state.bets[other])));

    const mustAct = (state, seat) => !state.folded[seat] && state.chips[seat] > 0
        && (state.bets[seat] < toMatch(state, seat)
            || (state.acted[seat] === null && hasRival(state, seat)));

    // What the player to move can do:
    //   call      chips needed to stay in, or 0 to check
    //   canRaise  whether they can bet or raise
    //   least     the smallest bet or raise, as the total for this round
    //   most      the total if they go all in
    function optionsFor(state, seat) {
        const { chips, bets, level, minRaise, acted } = state;
        const most = bets[seat] + chips[seat];
        // An all in that is less than a full raise doesn't let those who have
        // already acted raise again.
        const isOpen = acted[seat] === null || level - acted[seat] >= minRaise;
        return {
            call: Math.min(chips[seat], Math.max(0, toMatch(state, seat) - bets[seat])),
            canRaise: isOpen && hasRival(state, seat) && most > level,
            least: Math.min(most, level + minRaise),
            most,
        };
    }

    // ----- Playing -----

    // A move is 'fold', 'check', 'call', { raise } with the total to bet for this
    // round, or 'next' at the end of a hand. Returns the next state, or null if
    // the move isn't allowed.
    function play(state, seat, move) {
        if (!Number.isInteger(seat) || seat < 0 || seat >= state.count
            || !canAct(state, seat) || result(state)) {
            return null;
        }
        if (state.end) {
            return move === 'next' ? nextHand({ ...state, ready: replace(state.ready, seat, true) }) : null;
        }
        const options = optionsFor(state, seat);
        let next = null;
        if (move === 'fold') {
            next = fold(state, seat);
        } else if (move === 'check' && options.call === 0) {
            next = {
                ...state,
                did: replace(state.did, seat, {
                    type: 'check', amount: 0, isAllIn: false, street: state.street,
                }),
            };
        } else if (move === 'call' && options.call > 0) {
            next = putIn(state, seat, options.call, 'call');
        } else if (isRaise(move, options)) {
            next = raise(state, seat, move.raise);
        }
        return next && goOn(
            { ...next, acted: replace(next.acted, seat, next.level) }, (seat + 1) % state.count);
    }

    const isRaise = (move, { canRaise, least, most }) => {
        const to = move?.raise;
        return canRaise && Number.isInteger(to) && to >= least && to <= most;
    };

    function fold(state, seat) {
        return {
            ...state,
            folded: replace(state.folded, seat, true),
            did: replace(state.did, seat, {
                type: 'fold', amount: 0, isAllIn: false, street: state.street,
            }),
        };
    }

    function raise(state, seat, to) {
        const added = to - state.level;
        return {
            ...putIn(state, seat, to - state.bets[seat], state.level ? 'raise' : 'bet'),
            level: to,
            minRaise: Math.max(state.minRaise, added),
            raiser: seat,
        };
    }

    // Finds who acts next, starting with this seat, or moves on to the next cards
    // or the end of the hand.
    function goOn(state, seat) {
        if (liveSeats(state).length > 1) {
            const turn = seatAfter(state.count, seat - 1 + state.count, (other) => mustAct(state, other));
            if (turn >= 0) {
                return { ...state, turn };
            }
        }
        const settled = returnUncalled(state);
        if (liveSeats(settled).length === 1 || settled.street === RIVER) {
            return finish(settled);
        }
        const street = settled.street + 1;
        const more = BOARD_SIZES[street] - settled.board.length;
        return goOn({
            ...settled,
            street,
            board: [...settled.board, ...settled.deck.slice(-more)],
            deck: settled.deck.slice(0, -more),
            bets: Array(settled.count).fill(0),
            level: 0,
            minRaise: blindsFor(settled.hand).big,
            acted: Array(settled.count).fill(null),
            raiser: null,
        }, (settled.button + 1) % settled.count);
    }

    // Gives back the part of the highest bet that nobody matched.
    function returnUncalled(state) {
        const { bets } = state;
        const top = Math.max(...bets);
        const seat = bets.indexOf(top);
        const extra = top - Math.max(...bets.filter((_, other) => other !== seat));
        if (extra <= 0 || state.folded[seat]) {
            return state;
        }
        return {
            ...state,
            chips: replace(state.chips, seat, state.chips[seat] + extra),
            bets: replace(bets, seat, top - extra),
            paid: replace(state.paid, seat, state.paid[seat] - extra),
            refund: { seat, amount: extra },
        };
    }

    // ----- Ending a hand -----

    // The main pot and any side pots, each with the seats that can win it.
    function makePots(state) {
        const { paid } = state;
        const live = liveSeats(state);
        const steps = [...new Set(live.map((seat) => paid[seat]))].sort((a, b) => a - b);
        let below = 0;
        return steps.map((step, i) => {
            // Someone who left may have put in more than anyone still here.
            const top = i === steps.length - 1 ? Infinity : step;
            const amount = sum(paid.map((value) => Math.min(value, top) - Math.min(value, below)));
            below = step;
            return { amount, seats: live.filter((seat) => paid[seat] >= step) };
        }).filter(({ amount }) => amount > 0);
    }

    // Shows whoever bet last on the river first, or else the first one after the
    // button. After that, nobody has to show a hand that can't win anything.
    function whoShows(state, pots, values) {
        const live = liveSeats(state);
        const shown = Array(state.count).fill(false);
        if (live.length === 1) {
            return shown;
        }
        // Everyone shows once someone is all in.
        if (live.some((seat) => state.chips[seat] === 0)) {
            return shown.map((_, seat) => live.includes(seat));
        }
        const first = live.includes(state.raiser) ? state.raiser
            : seatAfter(state.count, state.button, (seat) => live.includes(seat));
        for (let i = 0; i < state.count; i++) {
            const seat = (first + i) % state.count;
            shown[seat] = live.includes(seat) && pots.some(({ seats }) => seats.includes(seat)
                && !seats.some((other) => shown[other] && values[other] > values[seat]));
        }
        return shown;
    }

    function finish(state) {
        const live = liveSeats(state);
        const isShowdown = live.length > 1;
        const values = state.cards.map((cards, seat) => (
            isShowdown && live.includes(seat) ? rankHand([...cards, ...state.board]) : 0));
        const made = makePots(state);
        const shown = whoShows(state, made, values);
        const won = Array(state.count).fill(0);
        const pots = made.map(({ amount, seats }) => {
            const best = Math.max(...seats.map((seat) => values[seat]));
            const winners = seats.filter((seat) => values[seat] === best);
            const share = Math.floor(amount / winners.length);
            winners.forEach((seat) => {
                won[seat] += share;
            });
            // Odd chips go to the first winners after the button.
            let seat = state.button;
            for (let odd = amount % winners.length; odd > 0; odd--) {
                seat = seatAfter(state.count, seat, (other) => winners.includes(other));
                won[seat]++;
            }
            return { amount, seats, winners };
        });
        return {
            ...state,
            turn: -1,
            chips: state.chips.map((amount, seat) => amount + won[seat]),
            end: { pots, won, shown },
        };
    }

    const nextHand = (state) => (state.chips.every((amount, seat) => amount === 0 || state.ready[seat])
        ? deal(state) : state);

    // ----- Ending the game -----

    function result(state) {
        const winners = seatsWhere(state, (seat) => state.chips[seat] > 0);
        return !state.end || winners.length > 1 ? null
            : { winners, reason: 'Nobody else has any chips.' };
    }

    // Someone who leaves folds, and takes the chips they haven't bet out of play.
    function drop(state, seat) {
        if (state.gone[seat]) {
            return state;
        }
        const next = {
            ...state,
            gone: replace(state.gone, seat, true),
            removed: state.removed + state.chips[seat],
            chips: replace(state.chips, seat, 0),
        };
        if (state.end) {
            return result(next) ? next : nextHand(next);
        }
        if (state.folded[seat]) {
            return next;
        }
        return goOn(fold(next, seat), state.turn);
    }

    // ----- What each seat can see -----

    // Leaves out the deck. Other people's cards are null unless they were shown at
    // the end of the hand, even when the whole game is over.
    function view(state, seat) {
        const { deck, ...rest } = state;
        return {
            ...rest,
            cards: state.cards.map((cards, owner) => (
                owner === seat || state.end?.shown[owner] ? cards : null)),
        };
    }

    return {
        seats: { min: 2, max: 6 },
        start, play, result, view, canAct, drop,
        START_CHIPS, HANDS_PER_LEVEL, HAND_NAMES, suitOf, rankOf, rankHand, kindOf, bestFive,
        blindsFor, optionsFor, liveSeats,
    };
})();
