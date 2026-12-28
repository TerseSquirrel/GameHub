(() => {
    'use strict';

    const NAME = 'minesweeper';
    const LEVELS = {
        easy: { cols: 9, rows: 9, mines: 10 },
        medium: { cols: 16, rows: 16, mines: 40 },
        hard: { cols: 30, rows: 16, mines: 99 },
    };
    const HOLD_MS = 400;
    const HOLD_MOVE_LIMIT = 10;
    const POPUP_DELAY_MS = 1000;

    const boardEl = document.getElementById('board');
    const minesLeftEl = document.getElementById('mines-left');
    const bestEl = document.getElementById('best');
    const levelEl = document.getElementById('level');
    const flagModeEl = document.getElementById('flag-mode');
    const timer = GameHub.createTimer(document.getElementById('time'), save);

    let level = 'easy';
    // Row-major cells: { mine, open, flag, count, el }.
    let cells = [];
    // Mines are placed on the first opening, so that it is always safe.
    let mined = false;
    // null while playing, then 'won' or 'lost'.
    let result = null;
    let explodedAt = -1;
    let flagMode = false;
    // Fastest win in seconds for each level.
    let best = {};

    // ----- Rules -----

    function neighbors(index) {
        const { cols, rows } = LEVELS[level];
        const row = Math.floor(index / cols);
        const col = index % cols;
        const found = [];
        for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
            for (let c = Math.max(0, col - 1); c <= Math.min(cols - 1, col + 1); c++) {
                if (r !== row || c !== col) {
                    found.push(r * cols + c);
                }
            }
        }
        return found;
    }

    function countMines() {
        cells.forEach((cell, i) => {
            cell.count = neighbors(i).filter((n) => cells[n].mine).length;
        });
        mined = true;
    }

    // Keeps mines away from the first cell and everything around it.
    function placeMines(first) {
        const safe = new Set([first, ...neighbors(first)]);
        const spots = cells.map((_, i) => i).filter((i) => !safe.has(i));
        for (let placed = 0; placed < LEVELS[level].mines; placed++) {
            const pick = Math.floor(Math.random() * spots.length);
            cells[spots[pick]].mine = true;
            spots[pick] = spots[spots.length - 1];
            spots.pop();
        }
        countMines();
    }

    // Opens cells, spreading out from any that have no mines around them.
    function openCells(indexes) {
        const queue = [...indexes];
        while (queue.length) {
            const index = queue.pop();
            const cell = cells[index];
            if (cell.open || cell.flag) {
                continue;
            }
            cell.open = true;
            if (cell.mine) {
                lose(index);
                return;
            }
            drawCell(index);
            if (cell.count === 0) {
                queue.push(...neighbors(index));
            }
        }
        if (cells.every((cell) => cell.open || cell.mine)) {
            win();
        }
    }

    function open(index) {
        const cell = cells[index];
        if (result || GameHub.isPopupOpen() || cell.flag) {
            return;
        }
        if (cell.open) {
            // A number with all its mines flagged opens the rest around it.
            const around = neighbors(index);
            if (cell.count && around.filter((n) => cells[n].flag).length === cell.count) {
                openCells(around);
            }
        } else {
            if (!mined) {
                placeMines(index);
            }
            timer.start();
            openCells([index]);
        }
        save();
    }

    function toggleFlag(index) {
        const cell = cells[index];
        if (result || GameHub.isPopupOpen() || cell.open) {
            return;
        }
        cell.flag = !cell.flag;
        drawCell(index);
        drawScore();
        save();
    }

    function win() {
        result = 'won';
        timer.stop();
        const seconds = timer.seconds();
        const isBest = best[level] === undefined || seconds < best[level];
        if (isBest) {
            best[level] = seconds;
        }
        cells.forEach((cell) => {
            cell.flag = cell.mine;
        });
        drawAll();
        GameHub.showPopup({
            title: 'You Win!',
            message: `You cleared the field in ${GameHub.formatTime(seconds)}.${isBest ? ' That is your best yet!' : ''}`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    function lose(index) {
        result = 'lost';
        explodedAt = index;
        timer.stop();
        drawAll();
        GameHub.showPopup({
            title: 'Game Over',
            message: 'You hit a mine.',
            lost: true,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    // ----- Drawing -----

    function drawCell(index) {
        const { mine, flag, count, el, open: isOpen } = cells[index];
        const showMine = result === 'lost' && mine && !flag;
        const wrong = result === 'lost' && flag && !mine;
        const showCount = isOpen && !mine && count > 0;

        el.classList.toggle('open', isOpen || showMine);
        el.classList.toggle('mine', showMine);
        el.classList.toggle('exploded', index === explodedAt);
        el.classList.toggle('wrong', wrong);
        el.dataset.count = showCount ? count : '';
        el.textContent = flag ? '🚩' : showMine ? '💣' : showCount ? count : '';

        const { cols } = LEVELS[level];
        const state = wrong ? 'wrong flag'
            : flag ? 'flagged'
                : showMine ? 'mine'
                    : isOpen ? `${count} nearby`
                        : 'closed';
        el.setAttribute('aria-label', `Row ${Math.floor(index / cols) + 1}, column ${(index % cols) + 1}, ${state}`);
    }

    function drawScore() {
        minesLeftEl.textContent = LEVELS[level].mines - cells.filter(({ flag }) => flag).length;
        bestEl.textContent = best[level] === undefined ? '-' : GameHub.formatTime(best[level]);
    }

    function drawAll() {
        cells.forEach((_, i) => drawCell(i));
        drawScore();
    }

    function setFlagMode(on) {
        flagMode = on;
        flagModeEl.setAttribute('aria-pressed', on);
    }

    // ----- Setup -----

    function save() {
        const indexesOf = (key) => cells.flatMap((cell, i) => (cell[key] ? [i] : []));
        GameHub.save(NAME, {
            level,
            mines: indexesOf('mine'),
            open: indexesOf('open'),
            flags: indexesOf('flag'),
            over: result !== null,
            seconds: timer.seconds(),
            best,
        });
    }

    function buildField() {
        const { cols, rows } = LEVELS[level];
        mined = false;
        result = null;
        explodedAt = -1;
        levelEl.value = level;
        setFlagMode(false);
        cells = Array.from({ length: cols * rows }, (_, i) => {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'cell';
            el.dataset.index = i;
            // Tab reaches the field once. Arrow keys move inside it.
            el.tabIndex = i === 0 ? 0 : -1;
            return { mine: false, open: false, flag: false, count: 0, el };
        });
        boardEl.style.setProperty('--cols', cols);
        boardEl.style.setProperty('--rows', rows);
        boardEl.replaceChildren(...cells.map(({ el }) => el));
        boardEl.scrollTo(0, 0);
    }

    function newGame() {
        GameHub.hidePopup();
        timer.reset();
        buildField();
        drawAll();
        save();
    }

    function canRestore({ mines, open: opened, flags, over }) {
        const { cols, rows, mines: total } = LEVELS[level];
        const valid = (list) => Array.isArray(list)
            && list.every((i) => Number.isInteger(i) && i >= 0 && i < cols * rows);
        return !over && valid(mines) && valid(opened) && valid(flags)
            && new Set(mines).size === total
            && !opened.some((i) => mines.includes(i) || flags.includes(i));
    }

    function start() {
        const saved = GameHub.load(NAME);
        best = saved.best || {};
        level = Object.keys(LEVELS).includes(saved.level) ? saved.level : 'easy';
        if (!canRestore(saved)) {
            newGame();
            return;
        }
        buildField();
        saved.mines.forEach((i) => { cells[i].mine = true; });
        saved.open.forEach((i) => { cells[i].open = true; });
        saved.flags.forEach((i) => { cells[i].flag = true; });
        countMines();
        timer.reset(saved.seconds || 0);
        drawAll();
        // Play has already begun, so the clock carries on.
        timer.start();
    }

    // ----- Input -----

    // The touch being held: { index, x, y, timer }.
    let hold = null;
    let ignoreClick = false;
    let pointerType = 'mouse';

    function cellIndex(event) {
        const el = event.target.closest('.cell');
        return el ? Number(el.dataset.index) : -1;
    }

    function cancelHold() {
        if (hold) {
            clearTimeout(hold.timer);
            hold = null;
        }
    }

    boardEl.addEventListener('pointerdown', (event) => {
        cancelHold();
        pointerType = event.pointerType;
        ignoreClick = false;
        const index = cellIndex(event);
        if (pointerType === 'mouse' || !event.isPrimary || index < 0) {
            return;
        }
        hold = {
            x: event.clientX,
            y: event.clientY,
            timer: setTimeout(() => {
                hold = null;
                // Lifting the finger must not open the cell as well.
                ignoreClick = true;
                toggleFlag(index);
                if (navigator.vibrate) {
                    navigator.vibrate(30);
                }
            }, HOLD_MS),
        };
    });

    boardEl.addEventListener('pointermove', (event) => {
        if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_MOVE_LIMIT) {
            cancelHold();
        }
    });

    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
        boardEl.addEventListener(type, cancelHold);
    }

    boardEl.addEventListener('click', (event) => {
        const index = cellIndex(event);
        if (ignoreClick || index < 0) {
            ignoreClick = false;
            return;
        }
        if (flagMode && !cells[index].open) {
            toggleFlag(index);
        } else {
            open(index);
        }
    });

    boardEl.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        const index = cellIndex(event);
        // A long touch also lands here, but the hold timer deals with those.
        if (pointerType === 'mouse' && index >= 0) {
            toggleFlag(index);
        }
    });

    boardEl.addEventListener('keydown', (event) => {
        const index = cellIndex(event);
        if (index < 0 || event.ctrlKey || event.altKey || event.metaKey) {
            return;
        }
        const { cols } = LEVELS[level];
        const col = index % cols;
        const next = {
            ArrowLeft: col > 0 ? index - 1 : index,
            ArrowRight: col < cols - 1 ? index + 1 : index,
            ArrowUp: index - cols,
            ArrowDown: index + cols,
        }[event.key];
        if (next !== undefined) {
            event.preventDefault();
            if (cells[next]) {
                cells[index].el.tabIndex = -1;
                cells[next].el.tabIndex = 0;
                cells[next].el.focus();
            }
        } else if (event.key.toLowerCase() === 'f') {
            toggleFlag(index);
        }
    });

    flagModeEl.addEventListener('click', () => setFlagMode(!flagMode));

    levelEl.addEventListener('change', () => {
        level = levelEl.value;
        newGame();
    });

    document.getElementById('new-game').addEventListener('click', newGame);

    start();
})();
