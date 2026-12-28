(() => {
    'use strict';

    const NAME = 'sudoku';
    const LEVELS = ['easy', 'medium', 'hard'];
    const POPUP_DELAY_MS = 600;
    const CHECK_LABEL_MS = 2000;
    const { PEERS } = SudokuPuzzles;

    const gridEl = document.getElementById('grid');
    const padEl = document.getElementById('pad');
    const bestEl = document.getElementById('best');
    const levelEl = document.getElementById('level');
    const notesEl = document.getElementById('notes');
    const undoEl = document.getElementById('undo');
    const checkEl = document.getElementById('check');
    const timer = GameHub.createTimer(document.getElementById('time'), save);

    let level = 'easy';
    let puzzle = [];
    let solution = [];
    // What is on the board now, with 0 for empty.
    let values = [];
    // Pencil notes: a sorted list of numbers for each cell.
    let notes = [];
    // Cells the Check button found to be wrong, until they change.
    let wrong = new Set();
    let history = [];
    let selected = -1;
    let noting = false;
    let solved = false;
    let checkTimer = 0;
    // Fastest solve in seconds for each level.
    let best = {};

    const cellEls = [];
    const padEls = [];

    // ----- Rules -----

    function canEdit(index) {
        return index >= 0 && !puzzle[index] && !solved && !GameHub.isPopupOpen();
    }

    // Runs a change to the board so that it can be undone.
    function change(edit) {
        history.push({ values: [...values], notes: [...notes] });
        edit();
        wrong.delete(selected);
        timer.start();
        solved = values.every((number, i) => number === solution[i]);
        draw();
        if (solved) {
            finish();
        }
        save();
    }

    function enterNumber(number, asNote) {
        if (!canEdit(selected)) {
            return;
        }
        if (asNote) {
            if (values[selected]) {
                return;
            }
            change(() => {
                const current = notes[selected];
                notes[selected] = current.includes(number)
                    ? current.filter((note) => note !== number)
                    : [...current, number].sort();
            });
            return;
        }
        // Entering the same number again clears it.
        if (values[selected] === number) {
            erase();
            return;
        }
        change(() => {
            values[selected] = number;
            notes[selected] = [];
            for (const peer of PEERS[selected]) {
                notes[peer] = notes[peer].filter((note) => note !== number);
            }
        });
    }

    function erase() {
        if (canEdit(selected) && (values[selected] || notes[selected].length)) {
            change(() => {
                values[selected] = 0;
                notes[selected] = [];
            });
        }
    }

    function undo() {
        if (history.length && !solved && !GameHub.isPopupOpen()) {
            ({ values, notes } = history.pop());
            wrong.clear();
            draw();
            save();
        }
    }

    function check() {
        if (solved) {
            return;
        }
        wrong = new Set(values.flatMap((number, i) => (number && number !== solution[i] ? [i] : [])));
        checkEl.textContent = wrong.size ? `${wrong.size} wrong` : 'All good';
        clearTimeout(checkTimer);
        checkTimer = setTimeout(resetCheck, CHECK_LABEL_MS);
        draw();
    }

    function resetCheck() {
        clearTimeout(checkTimer);
        checkEl.textContent = 'Check';
    }

    function finish() {
        timer.stop();
        const seconds = timer.seconds();
        const isBest = best[level] === undefined || seconds < best[level];
        if (isBest) {
            best[level] = seconds;
        }
        select(-1);
        GameHub.showPopup({
            title: 'Solved!',
            message: `You finished in ${GameHub.formatTime(seconds)}.${isBest ? ' That is your best yet!' : ''}`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    // ----- Drawing -----

    function draw() {
        const number = values[selected] || 0;
        cellEls.forEach((el, i) => {
            const value = values[i];
            const conflict = value !== 0 && PEERS[i].some((peer) => values[peer] === value);
            el.classList.toggle('given', puzzle[i] !== 0);
            el.classList.toggle('selected', i === selected);
            el.classList.toggle('related', selected >= 0 && PEERS[selected].includes(i));
            el.classList.toggle('same', number !== 0 && value === number);
            el.classList.toggle('conflict', conflict);
            el.classList.toggle('wrong', wrong.has(i));
            drawContents(el, value, notes[i]);

            const state = value ? `${value}${puzzle[i] ? ', given' : ''}${conflict ? ', repeated' : ''}`
                : notes[i].length ? `notes ${notes[i].join(' ')}`
                    : 'empty';
            el.setAttribute('aria-label', `Row ${Math.floor(i / 9) + 1}, column ${(i % 9) + 1}, ${state}`);
        });
        padEls.forEach((el, i) => {
            el.classList.toggle('used', values.filter((value) => value === i + 1).length >= 9);
        });
        undoEl.disabled = history.length === 0;
        bestEl.textContent = best[level] === undefined ? '-' : GameHub.formatTime(best[level]);
    }

    function drawContents(el, value, cellNotes) {
        if (value || !cellNotes.length) {
            el.textContent = value || '';
            return;
        }
        const notesGrid = document.createElement('span');
        notesGrid.className = 'notes';
        for (let number = 1; number <= 9; number++) {
            const note = document.createElement('span');
            note.textContent = cellNotes.includes(number) ? number : '';
            notesGrid.append(note);
        }
        el.replaceChildren(notesGrid);
    }

    function select(index) {
        selected = index;
        if (index >= 0) {
            // Tab reaches the grid once. Arrow keys move inside it.
            cellEls.forEach((el, i) => { el.tabIndex = i === index ? 0 : -1; });
            cellEls[index].focus({ preventScroll: true });
            if (!solved) {
                timer.start();
            }
        }
        draw();
    }

    function setNoting(on) {
        noting = on;
        notesEl.setAttribute('aria-pressed', on);
        padEl.classList.toggle('noting', on);
    }

    // ----- Setup -----

    function save() {
        GameHub.save(NAME, {
            level, puzzle, solution, values, notes, seconds: timer.seconds(), best,
        });
    }

    function startBoard() {
        history = [];
        wrong.clear();
        selected = -1;
        solved = false;
        levelEl.value = level;
        setNoting(false);
        resetCheck();
        draw();
    }

    function newGame() {
        GameHub.hidePopup();
        ({ puzzle, solution } = SudokuPuzzles.create(level));
        values = [...puzzle];
        notes = Array.from({ length: 81 }, () => []);
        timer.reset();
        startBoard();
        save();
    }

    function canRestore(saved) {
        const isBoard = (board, lowest) => Array.isArray(board) && board.length === 81
            && board.every((number) => Number.isInteger(number) && number >= lowest && number <= 9);
        return isBoard(saved.puzzle, 0) && isBoard(saved.solution, 1) && isBoard(saved.values, 0)
            && Array.isArray(saved.notes) && saved.notes.length === 81 && saved.notes.every(Array.isArray)
            && saved.values.some((number, i) => number !== saved.solution[i]);
    }

    function start() {
        for (let i = 0; i < 81; i++) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'cell';
            el.tabIndex = i === 0 ? 0 : -1;
            el.addEventListener('click', () => select(i));
            cellEls.push(el);
        }
        gridEl.append(...cellEls);
        for (let number = 1; number <= 9; number++) {
            const el = document.createElement('button');
            el.type = 'button';
            el.textContent = number;
            el.addEventListener('click', () => enterNumber(number, noting));
            padEls.push(el);
        }
        padEl.append(...padEls);

        const saved = GameHub.load(NAME);
        best = saved.best || {};
        level = LEVELS.includes(saved.level) ? saved.level : 'easy';
        if (!canRestore(saved)) {
            newGame();
            return;
        }
        ({ puzzle, solution, values, notes } = saved);
        timer.reset(saved.seconds || 0);
        startBoard();
    }

    // ----- Input -----

    document.addEventListener('keydown', (event) => {
        if (event.target === levelEl || GameHub.isPopupOpen() || event.altKey) {
            return;
        }
        if (event.ctrlKey || event.metaKey) {
            if (event.key.toLowerCase() === 'z') {
                event.preventDefault();
                undo();
            }
            return;
        }

        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        // The code stays the same when Shift is held, unlike the key.
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
        if (step) {
            event.preventDefault();
            const from = Math.max(selected, 0);
            const row = Math.min(8, Math.max(0, Math.floor(from / 9) + step[0]));
            const col = Math.min(8, Math.max(0, (from % 9) + step[1]));
            select(selected < 0 ? 0 : row * 9 + col);
        } else if (digit) {
            event.preventDefault();
            enterNumber(Number(digit[1]), noting || event.shiftKey);
        } else if (event.key === 'Backspace' || event.key === 'Delete' || event.key === '0') {
            event.preventDefault();
            erase();
        } else if (event.key.toLowerCase() === 'n') {
            setNoting(!noting);
        }
    });

    notesEl.addEventListener('click', () => setNoting(!noting));
    document.getElementById('erase').addEventListener('click', erase);
    undoEl.addEventListener('click', undo);
    checkEl.addEventListener('click', check);

    levelEl.addEventListener('change', () => {
        level = levelEl.value;
        newGame();
    });

    document.getElementById('new-game').addEventListener('click', newGame);

    start();
})();
