// The rules of Dominoes, shared by the page and the online rooms.
globalThis.DominoesRules = (() => {
    'use strict';

    const HIGHEST = 6;
    const TARGET = 100;
    // The tiles as [low, high]. Elsewhere a tile is its place in this list.
    const TILES = [];
    for (let low = 0; low <= HIGHEST; low++) {
        for (let high = low; high <= HIGHEST; high++) {
            TILES.push([low, high]);
        }
    }

    const handSize = (count) => (count === 2 ? 7 : 5);
    const pipsOf = (hand) => hand.reduce((sum, tile) => sum + TILES[tile][0] + TILES[tile][1], 0);
    const total = (numbers) => numbers.reduce((sum, number) => sum + number, 0);
    const replace = (list, index, value) => list.map((old, i) => (i === index ? value : old));

    function shuffle(list) {
        const shuffled = [...list];
        const random = crypto.getRandomValues(new Uint32Array(list.length));
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = random[i] % (i + 1);
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    // ----- The line -----

    // Whether the first double can be played on across the line too. That is only in
    // a game with isCross, once it has a tile on both sides of it.
    const isOpen = ({ line, spinner }) => Number.isInteger(spinner)
        && spinner > 0 && spinner < line.length - 1;

    // The numbers at the open ends, or null before the first tile. The start and the
    // end of the line come first, and then the two arms if there are any.
    function endsOf(state) {
        const { line, spinner, arms } = state;
        if (!line.length) {
            return null;
        }
        const ends = [line[0][0], line[line.length - 1][1]];
        return isOpen(state)
            ? [...ends, ...arms.map((arm) => arm.at(-1)?.[1] ?? line[spinner][0])] : ends;
    }

    // Which ends a tile fits, as places in the list above.
    function sidesFor(state, tile) {
        const ends = endsOf(state);
        return ends ? ends.flatMap((end, side) => (TILES[tile].includes(end) ? [side] : [])) : [1];
    }

    const canPlayFrom = (state, hand) => hand.some((tile) => sidesFor(state, tile).length > 0);

    // ----- Rounds -----

    // state has:
    //   hands, pile  tiles
    //   line         tiles as they lie, each [left, right]
    //   first        where the round's first tile is in the line
    //   isCross      whether the first double can be played on in four ways
    //   spinner      where that double is in the line, or null
    //   arms         the tiles going each way across it, each [near, far]
    //   turn         who plays, or who played last once the round is over
    //   lead         who started the round
    //   drawn        how many tiles they have drawn this turn
    //   did          each seat's last turn, { drew, tile, passed }, or null
    //   latest       who did something last
    //   lacks        numbers each seat has shown it didn't have
    //   out          who has left
    //   roundEnd     null, or { winner, gained, isBlocked, counts }
    function deal({
        count, scores, out, round, isCross,
    }, lead) {
        const tiles = shuffle(TILES.map((_, tile) => tile));
        const size = handSize(out.filter((isOut) => !isOut).length);
        return {
            count,
            scores,
            out,
            round,
            hands: out.map((isOut) => (isOut ? [] : tiles.splice(0, size))),
            pile: tiles,
            line: [],
            first: 0,
            isCross,
            spinner: null,
            arms: [[], []],
            turn: lead,
            lead,
            drawn: 0,
            did: Array(count).fill(null),
            latest: null,
            lacks: Array.from({ length: count }, () => []),
            roundEnd: null,
        };
    }

    function nextSeat({ count, out }, seat) {
        for (let i = 1; i <= count; i++) {
            const next = (seat + i) % count;
            if (!out[next]) {
                return next;
            }
        }
        return seat;
    }

    // Moves on to the next player who can do something. The others pass.
    function advance(state) {
        const did = [...state.did];
        let { latest } = state;
        const lacks = [...state.lacks];
        for (let i = 1; i <= state.count; i++) {
            const seat = (state.turn + i) % state.count;
            if (state.out[seat]) {
                continue;
            }
            if (state.pile.length || canPlayFrom(state, state.hands[seat])) {
                return { ...state, did, latest, lacks, turn: seat, drawn: 0 };
            }
            // Whoever drew the last tile and still couldn't play has passed already.
            if (seat !== state.turn || !did[seat]?.passed) {
                did[seat] = { drew: 0, tile: null, passed: true };
                latest = seat;
            }
            lacks[seat] = noteLacks(state, seat);
        }
        return endRound({ ...state, did, latest, lacks }, null);
    }

    const noteLacks = (state, seat) => [...new Set([...state.lacks[seat], ...endsOf(state)])];

    // winner has played every tile, or is null if nobody can go on.
    function endRound(state, winner) {
        const isBlocked = winner === null;
        const counts = state.hands.map(pipsOf);
        let best = winner;
        if (isBlocked) {
            const playing = counts.map((_, seat) => seat).filter((seat) => !state.out[seat]);
            const lowest = Math.min(...playing.map((seat) => counts[seat]));
            const lightest = playing.filter((seat) => counts[seat] === lowest);
            best = lightest.length === 1 ? lightest[0] : null;
        }
        // In a blocked round the winner's own tiles are taken off.
        const gained = best === null ? 0 : total(counts) - 2 * counts[best];
        const points = Math.max(0, gained);
        return {
            ...state,
            scores: best === null ? state.scores
                : replace(state.scores, best, state.scores[best] + points),
            roundEnd: { winner: best, gained: points, isBlocked, counts },
        };
    }

    // ----- Moves -----

    function draw(state) {
        const { turn, hands, pile } = state;
        if (!pile.length || canPlayFrom(state, hands[turn])) {
            return null;
        }
        const drawn = state.drawn + 1;
        const hand = [...hands[turn], pile[pile.length - 1]];
        const next = {
            ...state,
            hands: replace(hands, turn, hand),
            pile: pile.slice(0, -1),
            drawn,
            did: replace(state.did, turn, { drew: drawn, tile: null, passed: false }),
            lacks: replace(state.lacks, turn, noteLacks(state, turn)),
            latest: turn,
        };
        if (next.pile.length || canPlayFrom(next, hand)) {
            return next;
        }
        return advance({
            ...next,
            did: replace(next.did, turn, { drew: drawn, tile: null, passed: true }),
        });
    }

    function place(state, tile, side) {
        const { turn, hands, line } = state;
        if (!hands[turn].includes(tile) || !sidesFor(state, tile).includes(side)) {
            return null;
        }
        const ends = endsOf(state);
        const [low, high] = TILES[tile];
        if (side > 1) {
            const laid = low === ends[side] ? [low, high] : [high, low];
            const arm = [...state.arms[side - 2], laid];
            return finishTurn({ ...state, arms: replace(state.arms, side - 2, arm) }, tile, side);
        }
        // The matching number goes against the line.
        const isTurned = ends && (side === 0 ? low === ends[0] : high === ends[1]);
        const laid = isTurned ? [high, low] : [low, high];
        const added = side === 0 ? 1 : 0;
        const isSpinner = state.isCross && state.spinner === null && low === high;
        return finishTurn({
            ...state,
            line: side === 0 ? [laid, ...line] : [...line, laid],
            first: state.first + added,
            spinner: isSpinner ? (side === 0 ? 0 : line.length)
                : Number.isInteger(state.spinner) ? state.spinner + added : null,
        }, tile, side);
    }

    // Takes a tile that has been laid out of the hand it came from.
    function finishTurn(state, tile, side) {
        const { turn, hands } = state;
        const hand = hands[turn].filter((other) => other !== tile);
        const next = {
            ...state,
            hands: replace(hands, turn, hand),
            did: replace(state.did, turn, { drew: state.drawn, tile, passed: false, side }),
            latest: turn,
        };
        return hand.length ? advance(next) : endRound(next, turn);
    }

    // A move is { tile, side }, 'draw', or 'next' to deal the next round.
    function play(state, seat, move) {
        if (state.out[seat] !== false || result(state)) {
            return null;
        }
        if (state.roundEnd) {
            const { winner } = state.roundEnd;
            const lead = winner !== null && !state.out[winner] ? winner : nextSeat(state, state.lead);
            return move === 'next' ? deal({ ...state, round: state.round + 1 }, lead) : null;
        }
        if (seat !== state.turn) {
            return null;
        }
        if (move === 'draw') {
            return draw(state);
        }
        return move && Number.isInteger(move.tile) && Number.isInteger(move.side)
            ? place(state, move.tile, move.side) : null;
    }

    function result({ out, scores }) {
        const left = out.map((_, seat) => seat).filter((seat) => !out[seat]);
        if (left.length < 2) {
            return { winners: left, reason: 'Everyone else left.' };
        }
        const winner = left.find((seat) => scores[seat] >= TARGET);
        return winner === undefined ? null
            : { winners: [winner], reason: `${scores[winner]} points.` };
    }

    // ----- For the rooms -----

    // Once a round is over every hand is shown. you marks a view, not a state.
    function view(state, seat, isOver) {
        const isOpen = isOver || state.roundEnd !== null;
        return {
            ...state,
            you: seat,
            hands: state.hands.map((hand, i) => (isOpen || i === seat ? hand : null)),
            sizes: state.hands.map((hand) => hand.length),
            pile: state.pile.length,
        };
    }

    // After a round anyone may deal the next one. On a shared device that is
    // whoever played last, so it doesn't change hands just for that.
    function canAct(state, seat) {
        return !state.out[seat] && seat === (state.roundEnd ? state.you ?? state.turn : state.turn);
    }

    // The tiles of someone who leaves go back in the pile.
    function drop(state, seat) {
        const next = {
            ...state,
            out: replace(state.out, seat, true),
            did: replace(state.did, seat, null),
            latest: state.latest === seat ? null : state.latest,
        };
        if (state.roundEnd) {
            return state.turn === seat ? { ...next, turn: nextSeat(next, seat) } : next;
        }
        next.pile = shuffle([...state.pile, ...state.hands[seat]]);
        next.hands = replace(state.hands, seat, []);
        return state.turn === seat ? advance(next) : next;
    }

    return {
        TILES,
        TARGET,
        seats: { min: 2, max: 4 },
        start: (starter, count, options) => deal({
            count,
            scores: Array(count).fill(0),
            out: Array(count).fill(false),
            round: 1,
            isCross: options?.variant === 'cross',
        }, starter),
        play,
        result,
        view,
        canAct,
        drop,
        endsOf,
        sidesFor,
        canPlayFrom,
        pipsOf,
    };
})();
