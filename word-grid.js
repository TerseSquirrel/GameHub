(() => {
    'use strict';

    const Rules = globalThis.WordGridRules;
    const { SIZE, CELLS } = Rules;
    const ALL_CELLS = Array.from({ length: CELLS }, (_, cell) => cell);

    // How much of a letter counts when dragging. The corners don't, so it is
    // easy to go diagonally.
    const TOUCH_RADIUS = 0.42;
    const LOW_SECONDS = 15;
    // The last few are counted down aloud.
    const TICK_SECONDS = 10;
    const NOTE_MS = 1500;
    // A word the room hasn't confirmed after this long is sent again.
    const RESEND_MS = 3000;
    const MISSED_COUNT = 12;

    // chance is how often a computer finds a word, each second.
    const LEVELS = {
        easy: { chance: 1 / 18, longest: 4 },
        hard: { chance: 1 / 5, longest: 7 },
    };

    const byId = (id) => document.getElementById(id);
    const cellsEl = byId('cells');
    const lineEl = byId('trail').querySelector('polyline');
    const wordEl = byId('word');
    const clearEl = byId('clear');
    const enterEl = byId('enter');
    const foundEl = byId('found');
    const hintEl = byId('hint');
    const reportEl = byId('report');
    const countdownEl = byId('countdown');
    const timeEl = byId('time');
    const modeEl = byId('mode');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

    // ----- Finding words -----

    // The squares that spell text, or null. isTyping is for a word that may go on.
    function findPath(grid, text, isTyping) {
        const step = (path, at) => {
            if (at >= text.length) {
                return path;
            }
            for (const cell of ALL_CELLS) {
                const letter = grid[cell];
                // While typing, a q on its own is enough for the Qu.
                const fits = text.startsWith(letter, at)
                    || (isTyping && letter === 'qu' && text.slice(at) === 'q');
                if (fits && !path.includes(cell)
                    && (!path.length || Rules.isBeside(path.at(-1), cell))) {
                    const found = step([...path, cell], at + letter.length);
                    if (found) {
                        return found;
                    }
                }
            }
            return null;
        };
        return step([], 0);
    }

    let solvedGrid = '';
    let solved = [];

    // Every word in a grid, as { word, path }, longest first.
    function solve(grid) {
        const key = grid.join('');
        if (key !== solvedGrid) {
            const canSpell = new RegExp(`^[${key}]{${Rules.SHORTEST},}$`);
            solvedGrid = key;
            solved = Dictionary.all()
                .filter((word) => canSpell.test(word))
                .map((word) => ({ word, path: findPath(grid, word) }))
                .filter(({ path }) => path)
                .sort((a, b) => b.word.length - a.word.length);
        }
        return solved;
    }

    function chooseMove(view, seat, level) {
        const { chance, longest } = LEVELS[level];
        if (!view.grid || Math.random() > chance) {
            return null;
        }
        const open = solve(view.grid).filter(({ word }) => word.length <= longest
            && !view.words[seat].includes(word));
        return open.length ? pickOne(open).path : null;
    }

    // ----- Page state -----

    let info = null;
    let path = [];
    let shownGrid = '';
    // Words sent to the room that it hasn't confirmed yet: word to { path, at }.
    const pending = new Map();
    // A message in place of the word: { text, kind }.
    let note = null;
    let noteTimer = 0;
    let isGridShown = false;
    let hasOpened = false;

    const canPick = () => info.canPlay && Boolean(info.view.grid) && !GameHub.isPopupOpen();
    const ownWords = () => {
        const words = info.view.words[info.viewer];
        return [...words, ...[...pending.keys()].filter((word) => !words.includes(word))];
    };

    // ----- Drawing -----

    const cellEls = ALL_CELLS.map((cell) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        el.dataset.cell = cell;
        cellsEl.append(el);
        return el;
    });

    const showLetter = (letter) => (letter === 'qu' ? 'Qu' : letter.toUpperCase());

    function drawChip({ word, points, isShared }) {
        const el = document.createElement('span');
        el.className = 'chip';
        el.classList.toggle('shared', Boolean(isShared));
        el.append(word);
        if (isShared) {
            el.title = 'Found by someone else too';
        } else {
            const pointsEl = document.createElement('b');
            pointsEl.textContent = ` ${points}`;
            el.append(pointsEl);
        }
        return el;
    }

    function drawPath() {
        cellEls.forEach((el, cell) => {
            el.classList.toggle('picked', path.includes(cell));
            el.classList.toggle('last', path.at(-1) === cell);
        });
        lineEl.setAttribute('points', path
            .map((cell) => `${(cell % SIZE) + 0.5},${Math.floor(cell / SIZE) + 0.5}`).join(' '));
        const word = path.length ? Rules.wordOf(info.view.grid, path) : '';
        const said = info.result
            ? { text: `You found ${plural(ownWords().length, 'word')}`, kind: '' } : note;
        wordEl.textContent = word || said?.text || '';
        wordEl.className = `word${!word && said ? ` note ${said.kind}` : ''}`;
    }

    let foundKey = '';

    function drawFound() {
        const words = info.result ? [] : ownWords();
        const key = words.join();
        if (key !== foundKey) {
            foundKey = key;
            foundEl.replaceChildren(...[...words].reverse()
                .map((word) => drawChip({ word, points: Rules.pointsFor(word) })));
        }
    }

    function drawReport() {
        const { view, names } = info;
        const section = (title, words) => {
            const heading = document.createElement('h2');
            heading.textContent = title;
            const list = document.createElement('div');
            list.append(...words.map(drawChip));
            return [heading, list];
        };
        const byLength = (a, b) => b.word.length - a.word.length || (a.word < b.word ? -1 : 1);
        const everyone = Rules.tally(view.words)
            .map((words, seat) => ({ words: words.sort(byLength), seat }))
            .filter(({ seat }) => !view.out.includes(seat))
            .sort((a, b) => Rules.totalOf(b.words) - Rules.totalOf(a.words));
        const found = new Set(view.words.flat());
        const missed = solve(view.grid).filter(({ word }) => !found.has(word));
        reportEl.replaceChildren(
            ...everyone.flatMap(({ words, seat }) => section(
                `${names[seat]}: ${plural(Rules.totalOf(words), 'point')}`, words)),
            ...(missed.length ? section(`Missed ${missed.length}, such as`,
                missed.slice(0, MISSED_COUNT)
                    .map(({ word }) => ({ word, points: Rules.pointsFor(word) }))) : []),
        );
        reportEl.scrollTop = 0;
    }

    let reportKey = '';

    function draw(next) {
        info = next;
        const { view, result, isWaiting } = info;
        const grid = isWaiting || !view.grid ? '' : view.grid.join('');
        if (grid !== shownGrid) {
            shownGrid = grid;
            pending.clear();
            path = [];
            note = null;
            isGridShown = false;
            cellEls.forEach((el, cell) => {
                el.textContent = grid ? showLetter(view.grid[cell]) : '';
                el.setAttribute('aria-label', grid ? showLetter(view.grid[cell]) : 'Hidden letter');
            });
        }
        if (!info.canPlay) {
            path = [];
        }
        resend();
        const isOver = Boolean(result);
        const canSeeReport = isOver && Boolean(view.grid);
        reportEl.hidden = !canSeeReport || isGridShown;
        const key = canSeeReport ? JSON.stringify([grid, view.words, info.names]) : '';
        if (key !== reportKey) {
            reportKey = key;
            if (key) {
                drawReport();
            }
        }
        countdownEl.hidden = isOver || isWaiting || view.wait === 0;
        countdownEl.textContent = view.wait || '';
        timeEl.textContent = GameHub.formatTime(view.left);
        timeEl.classList.toggle('low', !isOver && view.left <= LOW_SECONDS);
        clearEl.hidden = isOver;
        // Makes room to say who won and what comes next.
        foundEl.hidden = isOver;
        hintEl.hidden = isOver;
        enterEl.textContent = !isOver ? 'Enter' : isGridShown ? 'Words' : 'Grid';
        cellEls.forEach((el) => {
            el.disabled = !info.canPlay;
        });
        drawPath();
        drawFound();
        if (!hasOpened) {
            hasOpened = true;
            if (!isWaiting && !result) {
                showRules(view.left < Rules.SECONDS ? 'Continue' : 'Start');
            }
        }
    }

    function describe({ view, result, names, count }) {
        if (!result) {
            return view.wait ? 'Get ready...' : 'Find words!';
        }
        if (count === 1) {
            const [words] = Rules.tally(view.words);
            return `Time! ${plural(words.length, 'word')}, ${plural(Rules.totalOf(words), 'point')}.`;
        }
        const winners = result.winners.map((seat) => names[seat]);
        const who = !winners.length ? 'Nobody wins.'
            : winners.length > 1 ? `${Party.joinNames(winners)} tie!`
                : winners[0] === 'You' ? 'You win!' : `${winners[0]} wins!`;
        return `${result.reason ?? 'Time!'} ${who}`;
    }

    // How many words so far, and then the points.
    const score = ({ view, result }, seat) => (
        result ? `${Rules.totalOf(Rules.tally(view.words)[seat])} pts` : view.counts[seat]);

    // ----- Making words -----

    function showNote(text, kind) {
        note = { text, kind };
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => {
            note = null;
            drawPath();
        }, NOTE_MS);
    }

    function resend() {
        for (const [word, sent] of pending) {
            if (info.view.words[info.viewer]?.includes(word)) {
                pending.delete(word);
            } else if (info.canPlay && Date.now() - sent.at > RESEND_MS) {
                sent.at = Date.now();
                party.play(sent.path);
            }
        }
    }

    function submit() {
        if (!path.length || !canPick()) {
            return;
        }
        const tried = path;
        const word = Rules.wordOf(info.view.grid, tried);
        const shown = word.toUpperCase();
        path = [];
        const isNew = word.length >= Rules.SHORTEST && !ownWords().includes(word) && Dictionary.has(word);
        (isNew ? Sound.good : Sound.bad)();
        if (word.length < Rules.SHORTEST) {
            showNote('Too short', 'bad');
        } else if (ownWords().includes(word)) {
            showNote(`${shown}: already found`, 'bad');
        } else if (!Dictionary.has(word)) {
            showNote(`${shown}: not in the dictionary`, 'bad');
        } else {
            showNote(`${shown}: ${plural(Rules.pointsFor(word), 'point')}`, 'good');
            // The next tick shows it was allowed, so show it as found until then.
            pending.set(word, { path: tried, at: Date.now() });
            party.play(tried);
        }
        drawPath();
        drawFound();
    }

    function setPath(next) {
        path = next;
        drawPath();
    }

    // Tapping goes on to a touching letter, back to one already used, or starts
    // again. Tapping the last letter again finishes the word.
    function tapCell(cell) {
        if (!canPick()) {
            return;
        }
        const at = path.indexOf(cell);
        if (at >= 0 && at === path.length - 1) {
            if (path.length === 1) {
                setPath([]);
            } else {
                submit();
            }
        } else if (at >= 0) {
            setPath(path.slice(0, at + 1));
        } else {
            setPath(path.length && Rules.isBeside(path.at(-1), cell) ? [...path, cell] : [cell]);
        }
    }

    // ----- Dragging -----

    // The press in progress: { id, cell, isDrag }. It is a tap until it reaches
    // a second letter.
    let press = null;

    function cellAt({ clientX, clientY }) {
        const { left, top, width } = cellsEl.getBoundingClientRect();
        const x = ((clientX - left) / width) * SIZE;
        const y = ((clientY - top) / width) * SIZE;
        const isInside = x >= 0 && y >= 0 && x < SIZE && y < SIZE
            && Math.hypot((x % 1) - 0.5, (y % 1) - 0.5) < TOUCH_RADIUS;
        return isInside ? Math.floor(y) * SIZE + Math.floor(x) : -1;
    }

    cellsEl.addEventListener('pointerdown', (event) => {
        const cell = Number(event.target.closest('.cell')?.dataset.cell ?? -1);
        if (press || event.button !== 0 || cell < 0 || !canPick()) {
            return;
        }
        press = { id: event.pointerId, cell, isDrag: false };
        cellsEl.setPointerCapture(event.pointerId);
    });

    cellsEl.addEventListener('pointermove', (event) => {
        if (event.pointerId !== press?.id || !canPick()) {
            return;
        }
        // A quick finger can cross a letter between two events.
        const moves = event.getCoalescedEvents?.() ?? [];
        (moves.length ? moves : [event]).forEach((move) => dragTo(cellAt(move)));
    });

    function dragTo(cell) {
        if (cell < 0 || (!press.isDrag && cell === press.cell)) {
            return;
        }
        if (!press.isDrag) {
            press.isDrag = true;
            path = [press.cell];
        }
        if (cell === path.at(-2)) {
            setPath(path.slice(0, -1));
        } else if (!path.includes(cell) && Rules.isBeside(path.at(-1), cell)) {
            setPath([...path, cell]);
        }
    }

    cellsEl.addEventListener('pointerup', (event) => {
        if (event.pointerId === press?.id) {
            const { cell, isDrag } = press;
            press = null;
            if (isDrag) {
                submit();
            } else {
                tapCell(cell);
            }
        }
    });

    cellsEl.addEventListener('pointercancel', () => {
        press = null;
        setPath([]);
    });

    // Presses are handled above. This is for the keyboard and screen readers.
    cellsEl.addEventListener('click', (event) => {
        if (event.detail === 0) {
            tapCell(Number(event.target.closest('.cell')?.dataset.cell));
        }
    });

    // ----- Buttons and typing -----

    clearEl.addEventListener('click', () => setPath([]));
    enterEl.addEventListener('click', () => {
        if (info.result) {
            isGridShown = !isGridShown;
            party.redraw();
        } else {
            submit();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || !info || !canPick()
            || event.target.closest('input, select')) {
            return;
        }
        const key = event.key.toLowerCase();
        if (/^[a-z]$/.test(key)) {
            const typed = path.length ? Rules.wordOf(info.view.grid, path) : '';
            // Typing the u of Qu changes nothing.
            if (key !== 'u' || !typed.endsWith('qu')) {
                setPath(findPath(info.view.grid, typed + key, true) ?? path);
            }
        } else if (key === 'backspace') {
            setPath(path.slice(0, -1));
        } else if (key === 'escape') {
            setPath([]);
        } else if (key === 'enter' && !event.target.closest('button, a')) {
            submit();
        }
    });

    function showRules(label) {
        GameHub.showPopup({
            title: 'Word Grid',
            message: 'Make words from letters that touch, in any direction, using each square '
                + 'once. You have three minutes. Longer words score more: 1, 2, 4, 6, 9 and 12 '
                + 'points for 3 to 8 letters. A word that more than one player finds scores nothing.',
            buttons: [{ label }],
        });
    }

    byId('rules').addEventListener('click', () => showRules('Close'));

    // ----- Starting -----

    const isWord = (word) => typeof word === 'string' && /^[a-z]{3,17}$/.test(word);
    const isSeconds = (value, most) => Number.isInteger(value) && value >= 0 && value <= most;

    // Words are heard when they are entered, in submit().
    function hear({ view: before }, { view }) {
        if (view.wait !== before.wait) {
            (view.wait ? Sound.tick : Sound.go)();
        } else if (view.left !== before.left) {
            if (view.left === 0) {
                Sound.timeUp();
            } else if (view.left === LOW_SECONDS) {
                Sound.alert();
            } else if (view.left <= TICK_SECONDS) {
                Sound.tick();
            }
        }
    }

    const party = Party.createGame({
        name: 'word-grid',
        hear,
        // Everyone plays at once.
        isTurn: () => false,
        rules: {
            ...Rules,
            // Playing alone is only for this device.
            seats: {
                max: Rules.seats.max,
                get min() {
                    return modeEl.value === 'online' ? Rules.seats.min : 1;
                },
            },
        },
        draw,
        chooseMove,
        describe,
        score,
        isLong: ({ view, viewer }) => view.counts[viewer] > 0,
        isValidState(state, count) {
            return state.count === count && isSeconds(state.left, Rules.SECONDS)
                && isSeconds(state.wait, 10) && state.out.length === 0
                && state.grid.length === CELLS && state.grid.every((letter) => /^([a-z]|qu)$/.test(letter))
                && state.words.length === count && state.words.every((list) => list.every(isWord));
        },
    });
})();
