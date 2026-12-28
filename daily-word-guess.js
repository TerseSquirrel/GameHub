(() => {
    'use strict';

    const NAME = 'daily-word-guess';
    const LINK = 'https://tersesquirrel.com/GameHub/daily-word-guess.html';
    const TRIES = 6;
    const LENGTH = 5;
    const DAY_MS = 24 * 60 * 60 * 1000;
    // The date of day 0. Months count from 0. Changing it changes every day's word.
    const FIRST_DATE = [2026, 11, 28];

    const STAGGER_MS = 260;
    // Halfway through the flip, when the letter is edge-on.
    const HALF_FLIP_MS = 180;
    const POPUP_DELAY_MS = 700;
    const MESSAGE_MS = 1800;
    const COPIED_MS = 2000;

    const KEY_ROWS = [
        [...'qwertyuiop'],
        [...'asdfghjkl'],
        ['Enter', ...'zxcvbnm', 'Backspace'],
    ];
    const MARK_NAMES = { right: 'right place', near: 'wrong place', none: 'not in the word' };
    const SHARE_SQUARES = { right: '\u{1F7E6}', near: '\u{1F7E8}', none: '\u{2B1C}' };

    const { answers } = WordLists;
    const answerSet = new Set(answers);
    const allowed = new Set([...answers, ...WordLists.guesses]);

    const boardEl = document.getElementById('board');
    const keyboardEl = document.getElementById('keyboard');
    const levelEl = document.getElementById('level');
    const statusEl = document.getElementById('status');
    const messageEl = document.getElementById('message');
    const announcerEl = document.getElementById('announcer');
    const newGameEl = document.getElementById('new-game');
    const hintEl = document.getElementById('hint');
    const panelEl = document.getElementById('panel');
    const shareEl = document.getElementById('share');
    const shareTextEl = document.getElementById('share-text');

    let mode = 'daily';
    // Each mode has its own game: { answer, guesses, typed }, and the day for daily.
    let games = {};
    let stats = {};

    const rowEls = [];
    const letterEls = [];
    const keyEls = new Map();

    // Steps of the guess being revealed that are still to come.
    let revealTimers = [];
    let messageTimer = 0;
    let copiedTimer = 0;

    // ----- Rules -----

    // Right places are taken first. What is left of the answer can then be used
    // up once each, so a repeated letter is never marked too often.
    function markGuess(guess, answer) {
        const marks = [...guess].map((letter, i) => (letter === answer[i] ? 'right' : 'none'));
        const unused = [...answer].filter((letter, i) => marks[i] !== 'right');
        marks.forEach((mark, i) => {
            const at = unused.indexOf(guess[i]);
            if (mark === 'none' && at >= 0) {
                marks[i] = 'near';
                unused.splice(at, 1);
            }
        });
        return marks;
    }

    function isWon({ answer, guesses }) {
        return guesses.at(-1) === answer;
    }

    function isOver(game) {
        return isWon(game) || game.guesses.length >= TRIES;
    }

    function type(letter) {
        const game = games[mode];
        if (!isOver(game) && game.typed.length < LENGTH) {
            game.typed += letter;
            drawRow(game.guesses.length);
            save();
        }
    }

    function erase() {
        const game = games[mode];
        if (game.typed) {
            game.typed = game.typed.slice(0, -1);
            drawRow(game.guesses.length);
            save();
        }
    }

    function submit() {
        settle();
        const game = games[mode];
        if (isOver(game)) {
            return;
        }
        const guess = game.typed;
        const problem = guess.length < LENGTH ? 'Not enough letters'
            : !allowed.has(guess) ? 'Not in the word list'
                : game.guesses.includes(guess) ? 'Already guessed'
                    : '';
        if (problem) {
            showMessage(problem);
            shake(rowEls[game.guesses.length]);
            return;
        }
        showMessage('');
        game.guesses.push(guess);
        game.typed = '';
        if (mode === 'daily' && isOver(game)) {
            recordDaily();
        }
        save();
        reveal(game);
    }

    // ----- Days -----

    // Days since the first date. The local date is counted as if it were in UTC,
    // where every day has 24 hours, so daylight saving can't shift it.
    function today() {
        const now = new Date();
        const date = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        return Math.round((date - Date.UTC(...FIRST_DATE)) / DAY_MS);
    }

    function wordForDay(day) {
        return answers[((day % answers.length) + answers.length) % answers.length];
    }

    // Moves on to the word for the current date, and returns whether it did.
    function updateDay() {
        const day = today();
        const game = games.daily;
        // Travelling west can go back a day. Keep the game already played there.
        if (game && (game.day === day || (game.day === day + 1 && game.guesses.length))) {
            return false;
        }
        games.daily = { day, answer: wordForDay(day), guesses: [], typed: '' };
        return true;
    }

    function timeToNextWord() {
        const [year, month, date] = FIRST_DATE;
        const next = new Date(year, month, date + games.daily.day + 1);
        const minutes = Math.ceil((next - Date.now()) / 60000);
        const hours = Math.floor(minutes / 60);
        return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
    }

    // Runs every second, and when the page is shown again.
    function tick() {
        if (document.hidden || revealTimers.length) {
            return;
        }
        if (updateDay()) {
            panelEl.close();
            save();
            if (mode === 'daily') {
                draw();
                showMessage('A new word is ready');
            }
        }
        drawStatus();
        drawPanelMessage();
    }

    // ----- Statistics -----

    function recordDaily() {
        const { day, guesses } = games.daily;
        stats.played++;
        if (!isWon(games.daily)) {
            stats.streak = 0;
            return;
        }
        stats.spread[guesses.length - 1]++;
        stats.streak = stats.lastWin === day - 1 ? stats.streak + 1 : 1;
        stats.best = Math.max(stats.best, stats.streak);
        stats.lastWin = day;
    }

    // A missed day ends the streak, even before the next game is finished.
    function currentStreak() {
        return stats.lastWin !== null && stats.lastWin >= games.daily.day - 1 ? stats.streak : 0;
    }

    function openPanel() {
        settle();
        const game = games.daily;
        const over = isOver(game);
        const won = isWon(game);
        const wins = stats.spread.reduce((sum, count) => sum + count, 0);
        const set = (id, text) => {
            document.getElementById(id).textContent = text;
        };

        const showResult = over && mode === 'daily';
        set('panel-title', showResult ? (won ? 'Solved!' : 'Out of tries') : 'Daily Stats');
        const titleEl = document.getElementById('panel-title');
        titleEl.classList.toggle('win', showResult && won);
        titleEl.classList.toggle('lose', showResult && !won);
        drawPanelMessage();
        set('played', stats.played);
        set('win-rate', stats.played ? `${Math.round((wins / stats.played) * 100)}%` : '-');
        set('panel-streak', currentStreak());
        set('best-streak', stats.best);
        drawSpread(won ? game.guesses.length : 0);

        shareEl.hidden = !over;
        shareEl.textContent = 'Share';
        shareTextEl.hidden = true;
        document.getElementById('practice').hidden = mode === 'practice';
        if (!panelEl.open) {
            panelEl.showModal();
        }
    }

    function drawPanelMessage() {
        const game = games.daily;
        const word = isOver(game) ? `The word was ${game.answer.toUpperCase()}. ` : '';
        document.getElementById('panel-message').textContent = `${word}Next word in ${timeToNextWord()}.`;
    }

    function drawSpread(latest) {
        const spreadEl = document.getElementById('spread');
        const most = Math.max(1, ...stats.spread);
        spreadEl.replaceChildren(...stats.spread.map((count, i) => {
            const row = document.createElement('div');
            row.className = 'spread-row';
            row.classList.toggle('latest', i + 1 === latest);
            const label = document.createElement('span');
            label.textContent = i + 1;
            const bar = document.createElement('span');
            bar.className = 'spread-bar';
            bar.style.setProperty('--share', count / most);
            bar.textContent = count;
            row.append(label, bar);
            return row;
        }));
        spreadEl.setAttribute('aria-label', stats.spread
            .map((count, i) => `${i + 1} ${i ? 'guesses' : 'guess'}: ${count}`)
            .join(', '));
    }

    // ----- Sharing -----

    function shareText() {
        const game = games.daily;
        const rows = game.guesses.map((guess) => markGuess(guess, game.answer)
            .map((mark) => SHARE_SQUARES[mark])
            .join(''));
        const score = isWon(game) ? game.guesses.length : 'X';
        return [`Daily Word Guess #${game.day + 1} ${score}/${TRIES}`, '', ...rows, '', LINK].join('\n');
    }

    async function share() {
        const text = shareText();
        let copied = true;
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // Try the older way, and leave the text selected to copy by hand.
            shareTextEl.value = text;
            shareTextEl.hidden = false;
            shareTextEl.focus();
            shareTextEl.select();
            try {
                copied = document.execCommand('copy');
            } catch {
                copied = false;
            }
            shareTextEl.hidden = copied;
        }
        shareEl.textContent = copied ? 'Copied!' : 'Copy the text above';
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
            shareEl.textContent = 'Share';
        }, COPIED_MS);
    }

    // ----- Drawing -----

    function draw() {
        for (let row = 0; row < TRIES; row++) {
            drawRow(row);
        }
        drawKeys();
        drawStatus();
    }

    function drawRow(row) {
        const { answer, guesses, typed } = games[mode];
        const guess = guesses[row];
        const letters = guess || (row === guesses.length ? typed : '');
        const marks = guess ? markGuess(guess, answer) : [];
        letterEls[row].forEach((el, i) => {
            el.classList.remove('flip');
            drawLetter(el, letters[i], marks[i]);
        });
    }

    function drawLetter(el, letter = '', mark = '') {
        el.textContent = letter;
        el.classList.toggle('filled', letter !== '');
        setMark(el, letter ? letter.toUpperCase() : 'Empty', mark);
    }

    function setMark(el, name, mark) {
        if (mark) {
            el.dataset.mark = mark;
        } else {
            delete el.dataset.mark;
        }
        el.setAttribute('aria-label', mark ? `${name}, ${MARK_NAMES[mark]}` : name);
    }

    // Each key shows the best mark its letter has been given.
    function drawKeys() {
        const { answer, guesses } = games[mode];
        const known = {};
        for (const guess of guesses) {
            markGuess(guess, answer).forEach((mark, i) => {
                const letter = guess[i];
                if (mark === 'right' || !known[letter] || known[letter] === 'none') {
                    known[letter] = mark;
                }
            });
        }
        for (const [key, el] of keyEls) {
            if (key.length === 1) {
                setMark(el, key.toUpperCase(), known[key]);
            }
        }
    }

    function drawStatus() {
        const game = games[mode];
        const word = isOver(game) ? `The word was ${game.answer.toUpperCase()}.` : '';
        const daily = mode === 'daily';
        statusEl.textContent = daily
            ? `${word || `Day ${game.day + 1}.`} Next word in ${timeToNextWord()}.`
            : word || 'Practice as many words as you like.';
        document.getElementById('streak').textContent = currentStreak();
        document.getElementById('streak-box').hidden = !daily;
        newGameEl.hidden = daily;
        hintEl.hidden = isOver(game);
        levelEl.value = mode;
    }

    function showMessage(text) {
        clearTimeout(messageTimer);
        messageEl.textContent = text;
        if (text) {
            messageTimer = setTimeout(() => {
                messageEl.textContent = '';
            }, MESSAGE_MS);
        }
    }

    function shake(el) {
        el.classList.remove('shake');
        void el.offsetWidth; // Restarts the animation.
        el.classList.add('shake');
    }

    // Turns the letters of the last guess over one after another.
    function reveal(game) {
        const row = game.guesses.length - 1;
        const guess = game.guesses[row];
        const marks = markGuess(guess, game.answer);
        const later = (step, delay) => revealTimers.push(setTimeout(step, delay));
        letterEls[row].forEach((el, i) => {
            later(() => el.classList.add('flip'), i * STAGGER_MS);
            later(() => drawLetter(el, guess[i], marks[i]), i * STAGGER_MS + HALF_FLIP_MS);
        });
        later(() => {
            settle();
            announcerEl.textContent = marks
                .map((mark, i) => `${guess[i].toUpperCase()} ${MARK_NAMES[mark]}`)
                .join(', ');
            if (isOver(game)) {
                revealTimers = [setTimeout(showResult, POPUP_DELAY_MS)];
            }
        }, LENGTH * STAGGER_MS + HALF_FLIP_MS);
    }

    // Shows the end of a reveal at once.
    function settle() {
        if (revealTimers.length) {
            revealTimers.forEach(clearTimeout);
            revealTimers = [];
            draw();
        }
    }

    function showResult() {
        settle();
        if (mode === 'daily') {
            openPanel();
            return;
        }
        const game = games.practice;
        const won = isWon(game);
        const count = game.guesses.length;
        GameHub.showPopup({
            title: won ? 'Solved!' : 'Out of tries',
            message: `The word was ${game.answer.toUpperCase()}.`
                + (won ? ` You found it in ${count} ${count === 1 ? 'guess' : 'guesses'}.` : ''),
            lost: !won,
            buttons: [{ label: 'New Game', onClick: newGame }],
        });
    }

    // ----- Saving -----

    function save() {
        GameHub.save(NAME, { mode, ...games, stats });
    }

    // Copies the guesses out of a saved game, or returns null if it makes no sense.
    function readGame(saved, answer) {
        const { guesses, typed } = saved || {};
        const valid = Array.isArray(guesses)
            && guesses.length <= TRIES
            && guesses.every((guess) => allowed.has(guess))
            && !guesses.slice(0, -1).includes(answer);
        if (!valid) {
            return null;
        }
        const game = { answer, guesses: [...guesses], typed: '' };
        if (!isOver(game) && /^[a-z]{0,5}$/.test(typed)) {
            game.typed = typed;
        }
        return game;
    }

    function readStats(saved) {
        const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
        const { played, streak, best, lastWin, spread } = saved || {};
        const counts = Array.from({ length: TRIES }, (_, i) => count(spread?.[i]));
        return {
            played: Math.max(count(played), counts.reduce((sum, value) => sum + value, 0)),
            streak: count(streak),
            best: Math.max(count(best), count(streak)),
            lastWin: Number.isInteger(lastWin) ? lastWin : null,
            spread: counts,
        };
    }

    function restore() {
        settle();
        const saved = GameHub.load(NAME);
        const day = saved.daily?.day;
        const daily = Number.isInteger(day) ? readGame(saved.daily, wordForDay(day)) : null;
        const word = saved.practice?.answer;
        mode = saved.mode === 'practice' ? 'practice' : 'daily';
        games = {
            daily: daily && { ...daily, day },
            practice: answerSet.has(word) ? readGame(saved.practice, word) : null,
        };
        stats = readStats(saved.stats);
        updateDay();
        games.practice ||= createPractice();
        draw();
    }

    // ----- Setup -----

    function createPractice() {
        // Never the last practice word, or today's word, which would give it away.
        const avoid = [games.practice?.answer, games.daily.answer];
        let answer;
        do {
            answer = answers[Math.floor(Math.random() * answers.length)];
        } while (avoid.includes(answer));
        return { answer, guesses: [], typed: '' };
    }

    function newGame() {
        if (mode !== 'practice') {
            return;
        }
        settle();
        GameHub.hidePopup();
        const { answer, guesses } = games.practice;
        const givenUp = guesses.length > 0 && !isOver(games.practice);
        games.practice = createPractice();
        showMessage(givenUp ? `The word was ${answer.toUpperCase()}` : '');
        draw();
        save();
    }

    function setMode(next) {
        settle();
        GameHub.hidePopup();
        showMessage('');
        mode = next;
        updateDay();
        draw();
        save();
    }

    function press(key) {
        if (panelEl.open || GameHub.isPopupOpen()) {
            return;
        }
        if (key === 'Enter') {
            submit();
        } else if (key === 'Backspace') {
            erase();
        } else {
            type(key);
        }
    }

    function buildBoard() {
        const guessesEl = document.createElement('div');
        guessesEl.className = 'guesses';
        for (let row = 0; row < TRIES; row++) {
            const rowEl = document.createElement('div');
            rowEl.className = 'guess';
            rowEl.setAttribute('role', 'group');
            rowEl.setAttribute('aria-label', `Guess ${row + 1}`);
            letterEls.push(Array.from({ length: LENGTH }, () => {
                const el = document.createElement('div');
                el.className = 'letter';
                el.setAttribute('role', 'img');
                rowEl.append(el);
                return el;
            }));
            rowEls.push(rowEl);
            guessesEl.append(rowEl);
        }
        boardEl.prepend(guessesEl);
    }

    function buildKeyboard() {
        for (const key of KEY_ROWS.flat()) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'key';
            el.dataset.key = key;
            el.textContent = key;
            if (key.length > 1) {
                el.classList.add('wide');
                el.textContent = key === 'Enter' ? 'Enter' : '⌫︎';
                el.setAttribute('aria-label', key);
            }
            keyEls.set(key, el);
            keyboardEl.append(el);
        }
    }

    // Keys act when touched, not when let go. Typing fast with two thumbs
    // overlaps the touches, and browsers send no clicks for those.
    let touchedKey = null;

    keyboardEl.addEventListener('pointerdown', (event) => {
        const el = event.target.closest('.key');
        if (el && event.button === 0) {
            touchedKey = el;
            press(el.dataset.key);
        }
    });

    // Clicks with no touch come from the Enter key, Space or a screen reader.
    keyboardEl.addEventListener('click', (event) => {
        const el = event.target.closest('.key');
        if (el && (el !== touchedKey || event.detail === 0)) {
            press(el.dataset.key);
        }
        touchedKey = null;
    });

    // Keeps the focus off the keys, so that a real Enter key isn't also a click.
    keyboardEl.addEventListener('mousedown', (event) => event.preventDefault());

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey
            || panelEl.open || GameHub.isPopupOpen()) {
            return;
        }
        const focused = document.activeElement;
        if (event.key === 'Enter') {
            // Leave Enter alone on a button or link that was reached with Tab.
            if (!event.repeat && !focused.closest('button, select, a')) {
                event.preventDefault();
                press('Enter');
            }
            return;
        }
        const isLetter = /^[a-z]$/i.test(event.key);
        if (isLetter || event.key === 'Backspace') {
            event.preventDefault();
            // Enter should now finish the word, not press the last button again.
            focused.blur();
            if (!event.repeat || !isLetter) {
                press(isLetter ? event.key.toLowerCase() : 'Backspace');
            }
        }
    });

    levelEl.addEventListener('change', () => {
        setMode(levelEl.value);
        levelEl.blur();
    });
    newGameEl.addEventListener('click', newGame);
    document.getElementById('stats').addEventListener('click', openPanel);
    shareEl.addEventListener('click', share);
    document.getElementById('close').addEventListener('click', () => panelEl.close());
    document.getElementById('practice').addEventListener('click', () => {
        panelEl.close();
        setMode('practice');
    });
    panelEl.addEventListener('click', (event) => {
        if (event.target === panelEl) {
            panelEl.close();
        }
    });

    // Another tab, or this page coming back from the history, may be out of date.
    window.addEventListener('storage', (event) => {
        if (event.key === `gamehub.${NAME}`) {
            restore();
        }
    });
    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            restore();
        }
    });
    document.addEventListener('visibilitychange', tick);

    buildBoard();
    buildKeyboard();
    restore();
    save();
    if (isOver(games[mode])) {
        showResult();
    }
    setInterval(tick, 1000);
})();
