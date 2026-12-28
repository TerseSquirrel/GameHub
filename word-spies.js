(() => {
    'use strict';

    const Rules = globalThis.WordSpiesRules;
    const {
        SIZE, COUNT, hasTeams, teamOf, isSpy,
    } = Rules;

    // Longer words than this are drawn smaller to fit.
    const LONG_WORD = 7;
    const TEAMS = ['Blue', 'Red'];
    // Shapes go with the colors, for people who can't tell those apart.
    const SHAPES = {
        0: '●', 1: '▲', '-': '–', x: '✖',
    };

    const byId = (id) => document.getElementById(id);
    const wordsEl = byId('words');
    const tallyEl = byId('tally');
    const clueEl = byId('clue');
    const historyEl = byId('history');
    const giveEl = byId('give');
    const clueWordEl = byId('clue-word');
    const clueCountEl = byId('clue-count');
    const chooseEl = byId('choose');
    const guessEl = byId('guess');
    const stopEl = byId('stop');
    const hintEl = byId('hint');

    const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

    let info = null;
    let refusal = '';

    // ----- Saying what is going on -----

    const teamName = (view, team) => (hasTeams(view) ? `the ${TEAMS[team]} team` : 'the team');
    const capital = (text) => text[0].toUpperCase() + text.slice(1);

    function kindName(kind) {
        return kind === 'x' ? 'a trap' : kind === '-' ? 'nobody\'s'
            : kind === '?' ? 'not known yet' : TEAMS[kind];
    }

    function describe({
        view, result, names, me, canPlay, viewer, mode,
    }) {
        const { turn, clue, spies, out } = view;
        const team = teamName(view, turn);
        if (result) {
            const { ended } = view;
            // Everyone else can leave without the game ending by its own rules.
            const winner = ended ? ended.team : teamOf(view, result.winners[0] ?? 0);
            if (winner !== null && ended && !hasTeams(view)) {
                return 'You found them all!';
            }
            const who = winner === null ? 'You lose this one.'
                : hasTeams(view) ? `${capital(teamName(view, winner))} wins!` : '';
            return `${who} ${result.reason}`.trim();
        }
        if (clue === null) {
            const spy = spies[turn];
            const isYou = canPlay && names[me] === 'You';
            const text = isYou ? 'You are the spymaster. Give a clue' : canPlay
                ? `${names[me]}, you are the spymaster. Give a clue`
                : `${names[spy]} is thinking of a clue`;
            return `${text} for ${team}.`;
        }
        const guessers = names.filter((_, seat) => teamOf(view, seat) === turn
            && !isSpy(view, seat) && !out.includes(seat));
        if (canPlay) {
            return mode === 'online' ? `You are guessing for ${team}.`
                : `${Party.joinNames(guessers)} ${guessers.length > 1 ? 'guess' : 'guesses'} for ${team}.`;
        }
        const own = teamOf(view, viewer);
        return `${capital(team)} is guessing.${
            own === turn ? '' : ` You are on ${teamName(view, own)}.`}`;
    }

    // The last word guessed, which may have ended the turn.
    function note({ view, result }) {
        const index = view.log.at(-1)?.guesses.at(-1);
        if (result || index === undefined) {
            return '';
        }
        return `${view.words[index].toUpperCase()} was ${kindName(view.key[index])}.`;
    }

    // Who the spymasters are, and how many games each player has won.
    function score({ view, wins }, seat) {
        return `${isSpy(view, seat) ? 'Spy' : ''} ${SHAPES[teamOf(view, seat)]}${wins[seat] || ''}`;
    }

    function showHistory() {
        const { view } = info;
        const lines = view.log.map(({
            team, word, count, guesses,
        }) => {
            const found = guesses.map((index) => (
                `${view.words[index].toUpperCase()} ${SHAPES[view.key[index]]}`));
            return `${SHAPES[team]} ${word.toUpperCase()} ${count}: ${found.join(', ') || 'no guesses'}`;
        });
        GameHub.showPopup({
            title: 'Clues',
            message: lines.join('\n') || 'No clues yet.',
            buttons: [{ label: 'Close' }],
        });
    }

    // ----- Drawing -----

    const wordEls = Array.from({ length: COUNT }, (_, index) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.index = index;
        wordsEl.append(el);
        return el;
    });

    function drawWord(el, index) {
        const { view, me, names, canPlay } = info;
        const isShown = view.shown[index];
        const kind = view.key[index];
        const isMine = view.marks[me] === index && canPlay;
        const pointers = names.filter((_, seat) => view.marks[seat] === index && seat !== me);
        el.className = 'word';
        el.classList.toggle('long', view.words[index].length > LONG_WORD);
        el.classList.toggle('shown', isShown);
        el.classList.toggle('marked', isMine);
        el.classList.toggle('open', canPlay && view.clue !== null && !isShown);
        el.dataset.kind = kind;
        const parts = [view.words[index]];
        if (kind !== '?') {
            parts.push(span('kind', SHAPES[kind]));
        }
        if (pointers.length) {
            parts.push(span('pointers', pointers.join(', ')));
        }
        el.replaceChildren(...parts);
        el.setAttribute('aria-pressed', isMine);
        el.setAttribute('aria-label', [
            view.words[index],
            isShown ? `guessed, ${kindName(kind)}` : kind === '?' ? '' : kindName(kind),
            pointers.length ? `picked by ${pointers.join(', ')}` : '',
        ].filter(Boolean).join(', '));
    }

    function span(className, text) {
        const el = document.createElement('span');
        el.className = className;
        el.textContent = text;
        return el;
    }

    function drawClue() {
        const { view, result } = info;
        const { clue, guesses, cluesLeft } = view;
        tallyEl.textContent = hasTeams(view)
            ? `${[0, 1].map((team) => `${SHAPES[team]} ${countLeft(team)}`).join(' ')} left`
            : `${SHAPES[0]} ${countLeft(0)} left, ${plural(cluesLeft, 'clue')}`;
        clueEl.replaceChildren(...(clue && !result ? [
            `${clue.word.toUpperCase()}: ${clue.count}`,
            span('guesses', `${guesses} ${guesses === 1 ? 'guess' : 'guesses'} left`),
        ] : []));
        historyEl.disabled = !view.log.length;
    }

    // Counted from what has been found, as most players can't see the rest.
    function countLeft(team) {
        const { view } = info;
        const total = !hasTeams(view) || view.first === team ? 8 : 7;
        return total - view.shown.filter((isShown, i) => (
            isShown && view.key[i] === String(team))).length;
    }

    function drawControls() {
        const { view, me, canPlay, result } = info;
        const isGiving = canPlay && view.clue === null;
        const isGuessing = canPlay && view.clue !== null;
        const mark = view.marks[me];
        giveEl.hidden = !isGiving;
        chooseEl.hidden = !isGuessing;
        guessEl.disabled = mark === null;
        guessEl.textContent = mark === null ? 'Guess' : `Guess ${view.words[mark]}`;
        stopEl.disabled = !view.log.at(-1)?.guesses.length;
        const text = refusal || (result ? ''
            : isGiving ? 'Hint at as many of your words as you can with one word. Your team only sees that and the number.'
                : isGuessing ? 'Tap a word and then Guess. Your turn goes on until you miss.'
                    : info.isWaiting ? 'Best with everyone in one room or on a call. There are no computer players.'
                        : 'Wait for your turn. Spymasters must keep a straight face!');
        if (hintEl.textContent !== text) {
            hintEl.textContent = text;
        }
        hintEl.classList.toggle('bad', Boolean(refusal));
    }

    function draw(next) {
        const before = info;
        info = next;
        const { view, viewer } = info;
        if (!before || before.viewer !== viewer || before.view.log.length !== view.log.length
            || before.view.words.join() !== view.words.join()) {
            refusal = '';
            clueWordEl.value = '';
            clueCountEl.value = '1';
        }
        wordEls.forEach(drawWord);
        drawClue();
        drawControls();
    }

    // ----- Input -----

    clueCountEl.append(...Array.from({ length: Rules.MOST_IN_CLUE }, (_, i) => new Option(i + 1)));

    giveEl.addEventListener('submit', (event) => {
        event.preventDefault();
        const clue = clueWordEl.value.trim();
        refusal = Rules.clueError(info.view.words, clue);
        if (refusal) {
            drawControls();
            clueWordEl.focus();
        } else {
            clueWordEl.blur();
            party.play({ clue, count: Number(clueCountEl.value) });
        }
    });

    clueWordEl.addEventListener('input', () => {
        refusal = '';
        drawControls();
    });

    wordsEl.addEventListener('click', (event) => {
        const index = Number(event.target.closest('.word')?.dataset.index ?? -1);
        const { view, me, canPlay } = info;
        if (index >= 0 && canPlay && view.clue !== null && !view.shown[index]) {
            party.play({ mark: view.marks[me] === index ? null : index });
        }
    });

    wordsEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE,
        }[event.key];
        const next = wordEls[Number(event.target.dataset.index) + step];
        if (next) {
            event.preventDefault();
            next.focus();
        }
    });

    guessEl.addEventListener('click', () => {
        const mark = info.view.marks[info.me];
        if (info.canPlay && mark !== null) {
            party.play({ guess: mark });
        }
    });
    stopEl.addEventListener('click', () => party.play({ stop: true }));
    historyEl.addEventListener('click', showHistory);

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules',
        message: 'Players take turns joining the Blue and Red teams, and each team has a spymaster, '
            + 'marked Spy, who changes every game. Only the spymasters see whose each word is. They '
            + 'give a one word clue and how many words it fits. Their team can guess that many and '
            + 'one more, until they miss. The first team to find all its words wins, but whoever '
            + 'guesses the trap ✖ loses at once.\n\nWith 2 or 3 players you work together: find 8 '
            + 'words with 6 clues, and mind the 3 traps.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    const isSeats = (list, count) => list.every(
        (seat) => Number.isInteger(seat) && seat >= 0 && seat < count);

    function hear({ view: before }, { view, result, viewer, mode }) {
        const guessed = view.shown.findIndex((isShown, i) => isShown && !before.shown[i]);
        if (guessed >= 0) {
            const kind = view.key[guessed];
            const isRight = kind === String(before.turn);
            const isMyTeam = mode === 'local' || Rules.teamOf(view, viewer) === before.turn;
            if (kind === 'x') {
                Sound.boom();
            } else if (isRight) {
                (isMyTeam ? Sound.good : Sound.capture)();
            } else {
                Sound.bad();
            }
        } else if (view.log.length > before.log.length && !result) {
            // A new clue.
            Sound.alert();
        } else if (view.turn !== before.turn) {
            Sound.pass();
        }
    }

    const party = Party.createGame({
        name: 'word-spies',
        hear,
        rules: Rules,
        hasSecrets: true,
        draw,
        describe,
        note,
        score,
        isLong: ({ view }) => view.log.length > 0,
        isValidState(state, count) {
            return state.count === count && state.words.length === COUNT
                && state.words.every((word) => /^[a-z]+$/.test(word))
                && /^[01x-]{25}$/.test(state.key) && state.shown.length === COUNT
                && state.marks.length === count && state.out.length === 0
                && state.spies.length === (count < 4 ? 1 : 2) && isSeats(state.spies, count)
                && [0, 1].includes(state.turn) && Number.isInteger(state.guesses)
                && state.log.every(({ guesses }) => isSeats(guesses, COUNT))
                && (state.clue === null || typeof state.clue.word === 'string')
                && (state.ended === null || typeof state.ended.reason === 'string');
        },
    });
})();
