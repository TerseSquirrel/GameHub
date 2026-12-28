// The rules of Word Spies, used by both the page and the online rooms.
//
// With four or more players, seats belong to two teams by turns: 0, 2, 4 and so
// on are team 0, and the rest are team 1. With two or three, everyone is on team
// 0, and they play together against a limited number of clues. Each team has one
// spymaster, who knows what every word is.
//
// key is a string with what each word is: '0' or '1' for a team's, '-' for
// nobody's, 'x' for a trap, or '?' in a view that may not say.
globalThis.WordSpiesRules = (() => {
    'use strict';

    const SIZE = 5;
    const COUNT = SIZE * SIZE;
    const PLAYERS_FOR_TEAMS = 4;
    // The team that goes first has one more word to find.
    const TEAM_KEY = '0'.repeat(8) + '1'.repeat(7) + '-'.repeat(9) + 'x';
    const TOGETHER_KEY = '0'.repeat(8) + '-'.repeat(14) + 'x'.repeat(3);
    const TOGETHER_CLUES = 6;
    const MOST_IN_CLUE = 9;

    // Everyday words, chosen because most of them mean more than one thing.
    const WORDS = `
        anchor angle apple apron arch arrow ash atlas ball balloon band bank bark barrel base
        basket bass bat bath battery beach beam bean bear beat bed beetle bell belt bench berry bill
        bird bishop bit blade blanket block board boat bolt bond bone book boot boss bottle bow
        bowl box branch brand break brick bridge brush bubble bucket bug bulb bull butter button
        buzz cabin cable cake calf camera camp canal candle cap card carpet carrot case cast castle
        cat cell chain chair chalk change charge chart check cheese cherry chess chest chick chip
        circle circus clay clip cloak clock cloud clover club coach coat code coin cold collar comb
        comet compass cone cook copper cord cork corn cotton court cover crab crane crash cream cricket
        cross crown crystal cup current curry curtain cycle dance dart date deck desert desk dial
        diamond dice dinner dish dock doctor dolphin door dragon drain draft drawer dream dress drill
        drink drive drop drum duck dust eagle ear earth echo egg elbow engine eraser eye face fair
        fairy fall fan feather fence field fig figure file film fin fire fish flag flash fleet flight
        flock floor flute fly foil fold foot forest fork fountain fox frame frog fuse game garden gate
        gear ghost giant glass globe glove glue goat gold grape grass gravity ground guard guitar gum
        hail hammer hand harbor harp hat hawk head heart helmet hen hero hide hill hinge hive hole
        honey hood hook horn horse hose hotel hour ice ink iron island ivory jack jam jar jelly jet
        jewel joker judge juice jump jungle kettle key kick king kite kitten knight knot lab ladder
        lake lamp land lap laser lawn leaf leather lemon lens letter library lift light lightning
        lily line link lion litter loaf lobster lock log lunch lung magnet mail map marble march mark
        mask mass mast match maze medal melon mercury message mill mine mint mirror mole monkey moon
        mortar moss moth mountain mouse mouth mud mug mummy museum mushroom music nail napkin needle
        nest net newspaper night notch note novel nurse nut oak oasis oil olive onion opera orange
        orbit organ oven owl pad page paint palace palm pan paper parade park parrot party passport
        paste patch path pearl pedal pen penguin pepper piano pie pigeon pillow pilot pin pine pipe
        pirate pit pitch pitcher pizza plane plant plate platform plot plug plum pocket point poker
        pole police pond pool port post pot potato pound powder present press prince print prize
        program puppet purse puzzle pyramid quarter queen quilt rabbit race racket radio rail rain
        ranch raven ray record ribbon riddle ring river road robin robot rock rocket roll roof root
        rope rose round row ruler sack saddle sail salad salt sand satellite saturn saucer saw scale
        scarf school science scoop score screen screw seal season seat second seed shadow shark sheet
        shell shelf ship shoe shop shower sign silk singer sink skate ski slide slip slipper smoke
        snail snow soap sock soil soldier spade speaker spell spider spike spin spoon spot spring
        square squash stable stadium staff stage stair stamp star state statue steam step stick
        stock stone storm story straw stream string strike sub sugar suit sun swallow swamp swan
        sweater swing switch table tablet tail tank tap tape target taxi teacher temple tennis tent
        thread throne thumb thunder ticket tie tiger time tin tip toast toe tomato tooth top torch
        tower toy track train trap treasure tree triangle trip trumpet trunk tube tulip tunnel turkey
        turtle twig twin umbrella vacuum valley van vase vault vest village violin volcano wagon
        waiter wall watch water wave wax web wedding well whale wheel whip whistle wick window wing
        winter wizard wolf wood wool worm yard yarn zebra zipper`.trim().split(/\s+/);

    // ----- Teams -----

    const hasTeams = ({ spies }) => spies.length > 1;
    const teamOf = (state, seat) => (hasTeams(state) ? seat % 2 : 0);
    const isSpy = (state, seat) => state.spies.includes(seat);
    const wordsLeft = ({ key, shown }, team) => [...key].filter(
        (kind, i) => kind === String(team) && !shown[i]).length;

    // Who is still here on a team.
    const membersOf = (state, team) => Array.from({ length: state.count }, (_, seat) => seat)
        .filter((seat) => teamOf(state, seat) === team && !state.out.includes(seat));

    // ----- Starting -----

    function shuffle(items) {
        const list = [...items];
        const random = crypto.getRandomValues(new Uint32Array(list.length));
        for (let i = list.length - 1; i > 0; i--) {
            const j = random[i] % (i + 1);
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list;
    }

    // starter goes round the table, so everyone gets to be spymaster.
    function start(starter, count) {
        const isTeams = count >= PLAYERS_FOR_TEAMS;
        const turn = isTeams ? starter % 2 : 0;
        const spies = [starter];
        if (isTeams) {
            // The next seat, unless the table is odd and that is the same team.
            const next = (starter + 1) % count;
            spies.push(next % 2 === turn ? starter - 1 : next);
        }
        const key = isTeams ? shuffle(TEAM_KEY) : shuffle(TOGETHER_KEY);
        return {
            count,
            // The team to play, the one that went first, and the clue if there is one yet.
            turn,
            first: turn,
            clue: null,
            // How many more words may be guessed for this clue.
            guesses: 0,
            // How many more clues there are when playing together.
            cluesLeft: isTeams ? null : TOGETHER_CLUES,
            spies: turn === 1 ? spies.reverse() : spies,
            words: shuffle(WORDS).slice(0, COUNT),
            // The key is written for team 0 going first.
            key: key.map((kind) => (turn === 1 && (kind === '0' || kind === '1')
                ? String(1 - kind) : kind)).join(''),
            shown: Array(COUNT).fill(false),
            // The word each seat is pointing at, or null.
            marks: Array(count).fill(null),
            // Every clue so far: { team, word, count, guesses }, guesses being words.
            log: [],
            out: [],
            // { team, reason } once it is over. team is null if nobody won.
            ended: null,
        };
    }

    // ----- Clues -----

    const ENDINGS = ['', 's', 'es', 'd', 'ed', 'er', 'ers', 'ing', 'y', 'ly'];
    const isEnding = (word, stem) => word.startsWith(stem)
        && ENDINGS.includes(word.slice(stem.length));

    // What is wrong with a clue, or an empty string.
    function clueError(words, clue) {
        if (typeof clue !== 'string' || !/^\p{L}{2,20}$/u.test(clue)) {
            return 'A clue is one word, with only letters.';
        }
        const lower = clue.toLowerCase();
        const close = words.find((word) => isEnding(lower, word) || isEnding(word, lower));
        return close ? `That is too close to ${close.toUpperCase()}, which is on the board.` : '';
    }

    // ----- Playing -----

    // Works on views too.
    function canAct(state, seat) {
        return !state.ended && Number.isInteger(seat) && seat >= 0 && seat < state.count
            && !state.out.includes(seat) && teamOf(state, seat) === state.turn
            && isSpy(state, seat) === (state.clue === null);
    }

    const replaceAt = (list, index, value) => list.map((old, i) => (i === index ? value : old));
    const end = (state, team, reason) => ({ ...state, ended: { team, reason } });

    function endTurn(state) {
        return state.cluesLeft === 0 ? end(state, null, 'There are no clues left.') : {
            ...state,
            turn: hasTeams(state) ? 1 - state.turn : 0,
            clue: null,
            guesses: 0,
            marks: state.marks.map(() => null),
        };
    }

    function giveClue(state, clue, count) {
        if (!Number.isInteger(count) || count < 1 || count > MOST_IN_CLUE
            || clueError(state.words, clue)) {
            return null;
        }
        const word = clue.toLowerCase();
        return {
            ...state,
            clue: { word, count },
            // One extra, for a word missed on an earlier turn.
            guesses: count + 1,
            cluesLeft: state.cluesLeft === null ? null : state.cluesLeft - 1,
            log: [...state.log, {
                team: state.turn, word, count, guesses: [],
            }],
        };
    }

    const isHidden = (state, index) => Number.isInteger(index) && index >= 0 && index < COUNT
        && !state.shown[index];

    function guess(state, index) {
        if (!isHidden(state, index)) {
            return null;
        }
        const last = state.log.at(-1);
        const next = {
            ...state,
            guesses: state.guesses - 1,
            shown: replaceAt(state.shown, index, true),
            marks: state.marks.map((mark) => (mark === index ? null : mark)),
            log: [...state.log.slice(0, -1), { ...last, guesses: [...last.guesses, index] }],
        };
        const kind = state.key[index];
        if (kind === 'x') {
            return end(next, hasTeams(state) ? 1 - state.turn : null,
                `${state.words[index].toUpperCase()} was a trap.`);
        }
        // Finding the other team's last word wins it for them.
        const done = (hasTeams(state) ? [0, 1] : [0]).find((team) => wordsLeft(next, team) === 0);
        if (done !== undefined) {
            return end(next, done, 'All their words are found.');
        }
        return kind === String(state.turn) && next.guesses > 0 ? next : endTurn(next);
    }

    // A move is { clue, count } from a spymaster. Their team can send { mark: index },
    // to show the others a word or null for none, then { guess: index }, and
    // { stop: true } once they have guessed something.
    function play(state, seat, move) {
        if (!canAct(state, seat) || !move || typeof move !== 'object') {
            return null;
        }
        if (state.clue === null) {
            return Object.hasOwn(move, 'clue') ? giveClue(state, move.clue, move.count) : null;
        }
        if (Object.hasOwn(move, 'mark')) {
            return move.mark === null || isHidden(state, move.mark)
                ? { ...state, marks: replaceAt(state.marks, seat, move.mark) } : null;
        }
        if (Object.hasOwn(move, 'guess')) {
            return guess(state, move.guess);
        }
        return move.stop === true && state.log.at(-1).guesses.length ? endTurn(state) : null;
    }

    function result(state) {
        if (!state.ended) {
            return null;
        }
        const { team, reason } = state.ended;
        return { winners: team === null ? [] : membersOf(state, team), reason };
    }

    // Only the spymasters may see what the words are before they are guessed.
    function view(state, seat, isOver) {
        return isOver || isSpy(state, seat) ? state : {
            ...state,
            key: [...state.key].map((kind, i) => (state.shown[i] ? kind : '?')).join(''),
        };
    }

    // The next player on the team takes over from a spymaster. A team needs two.
    function drop(state, seat) {
        const team = teamOf(state, seat);
        const next = {
            ...state, out: [...state.out, seat], marks: replaceAt(state.marks, seat, null),
        };
        const members = membersOf(next, team);
        if (members.length < 2) {
            return end(next, hasTeams(state) ? 1 - team : null, 'A team has too few players left.');
        }
        if (!isSpy(state, seat)) {
            return next;
        }
        const spy = members.find((member) => member > seat) ?? members[0];
        return {
            ...next,
            spies: state.spies.map((old) => (old === seat ? spy : old)),
            marks: replaceAt(next.marks, spy, null),
        };
    }

    return {
        seats: { min: 2, max: 8 },
        start, play, result, view, drop, canAct,
        SIZE, COUNT, MOST_IN_CLUE, WORDS, hasTeams, teamOf, isSpy, clueError,
    };
})();
