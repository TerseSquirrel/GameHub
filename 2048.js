(() => {
    'use strict';

    const SIZE = 4;
    const WIN_VALUE = 2048;
    const SLIDE_MS = 120;
    const OVERLAY_DELAY_MS = 500;
    const SWIPE_THRESHOLD = 24;
    const STORAGE_KEY = 'gamehub.2048';

    const KEYS = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
        KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
    };

    const boardEl = document.getElementById('board');
    const cellsEl = document.getElementById('cells');
    const tilesEl = document.getElementById('tiles');
    const scoreEl = document.getElementById('score');
    const bestEl = document.getElementById('best');
    const overlayEl = document.getElementById('overlay');
    const overlayTitleEl = document.getElementById('overlay-title');
    const overlayMessageEl = document.getElementById('overlay-message');
    const keepPlayingEl = document.getElementById('keep-playing');
    const overlayNewGameEl = document.getElementById('overlay-new-game');

    // Row-major array of SIZE * SIZE entries, each null or { value, el }.
    let grid = [];
    let score = 0;
    let best = 0;
    let won = false;
    let over = false;

    // Finishes the merges of the move being animated.
    let finishSlide = null;
    let slideTimer = 0;
    let overlayTimer = 0;

    // ----- Rules -----

    // Cell indexes of each line, starting from the edge the tiles slide toward.
    function linesFor(direction) {
        const lines = [];
        for (let i = 0; i < SIZE; i++) {
            const line = [];
            for (let j = 0; j < SIZE; j++) {
                const vertical = direction === 'up' || direction === 'down';
                line.push(vertical ? j * SIZE + i : i * SIZE + j);
            }
            if (direction === 'down' || direction === 'right') {
                line.reverse();
            }
            lines.push(line);
        }
        return lines;
    }

    // Slides the grid. Each tile merges at most once per move.
    function slide(direction) {
        const next = Array(SIZE * SIZE).fill(null);
        const merges = [];
        let moved = false;

        for (const line of linesFor(direction)) {
            let filled = 0;
            let candidate = null;
            for (const from of line) {
                const tile = grid[from];
                if (!tile) {
                    continue;
                }
                if (candidate && candidate.value === tile.value) {
                    const to = line[filled - 1];
                    candidate.value *= 2;
                    merges.push({ kept: candidate, removed: tile, to });
                    candidate = null;
                    moved = true;
                } else {
                    const to = line[filled++];
                    next[to] = tile;
                    candidate = tile;
                    moved = moved || to !== from;
                }
            }
        }
        return { next, merges, moved };
    }

    function canMove() {
        return grid.some((tile, i) => {
            if (!tile) {
                return true;
            }
            const right = i % SIZE < SIZE - 1 ? grid[i + 1] : null;
            const below = grid[i + SIZE];
            return (right && right.value === tile.value) || (below && below.value === tile.value);
        });
    }

    function spawnTile() {
        const empty = [];
        grid.forEach((tile, i) => {
            if (!tile) {
                empty.push(i);
            }
        });
        const index = empty[Math.floor(Math.random() * empty.length)];
        grid[index] = createTile(Math.random() < 0.9 ? 2 : 4, index);
    }

    function move(direction) {
        if (over || overlayEl.classList.contains('visible')) {
            return;
        }
        settle();

        const { next, merges, moved } = slide(direction);
        if (!moved) {
            return;
        }

        grid = next;
        grid.forEach((tile, i) => tile && placeTile(tile, i));
        merges.forEach(({ removed, to }) => placeTile(removed, to));

        finishSlide = () => {
            for (const { kept, removed } of merges) {
                removed.el.remove();
                drawTile(kept);
                kept.el.classList.remove('new');
                kept.el.classList.add('merged');
            }
        };
        slideTimer = setTimeout(settle, SLIDE_MS);

        score += merges.reduce((sum, { kept }) => sum + kept.value, 0);
        best = Math.max(best, score);
        spawnTile();
        updateScore();

        const justWon = !won && merges.some(({ kept }) => kept.value >= WIN_VALUE);
        won = won || justWon;
        over = !canMove();
        save();

        if (over || justWon) {
            overlayTimer = setTimeout(showOverlay, OVERLAY_DELAY_MS);
        }
    }

    // ----- Drawing -----

    function createTile(value, index) {
        const el = document.createElement('div');
        el.className = 'tile new';
        const face = document.createElement('div');
        face.className = 'tile-face';
        el.append(face);
        const tile = { value, el };
        drawTile(tile);
        placeTile(tile, index);
        tilesEl.append(el);
        return tile;
    }

    function drawTile({ value, el }) {
        const face = el.firstElementChild;
        face.textContent = value;
        face.dataset.value = value;
        face.dataset.digits = String(value).length;
    }

    function placeTile({ el }, index) {
        el.style.setProperty('--row', Math.floor(index / SIZE));
        el.style.setProperty('--col', index % SIZE);
        el.classList.remove('merged');
    }

    function settle() {
        clearTimeout(slideTimer);
        if (finishSlide) {
            finishSlide();
            finishSlide = null;
        }
    }

    function updateScore() {
        scoreEl.textContent = score;
        bestEl.textContent = best;
    }

    function showOverlay() {
        overlayTitleEl.textContent = over ? 'Game Over' : 'Congratulations!';
        overlayTitleEl.classList.toggle('lose', over);
        overlayTitleEl.classList.toggle('win', !over);
        overlayMessageEl.textContent = over
            ? `No moves left. You scored ${score}.`
            : `You reached ${WIN_VALUE}! Continue this game or start a new one?`;
        keepPlayingEl.hidden = over;
        overlayEl.classList.add('visible');
        (over ? overlayNewGameEl : keepPlayingEl).focus();
    }

    function hideOverlay() {
        clearTimeout(overlayTimer);
        overlayEl.classList.remove('visible');
        document.activeElement.blur();
    }

    // ----- Saving -----

    function save() {
        const cells = grid.map((tile) => (tile ? tile.value : 0));
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ cells, score, best, won }));
        } catch {
            // Storage can be blocked or full. The game still works without it.
        }
    }

    function load() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
        } catch {
            return {};
        }
    }

    function isValidBoard(cells) {
        return Array.isArray(cells)
            && cells.length === SIZE * SIZE
            && cells.some((value) => value > 0)
            && cells.every((value) => value === 0
                || (Number.isInteger(value) && value >= 2 && Number.isInteger(Math.log2(value))));
    }

    // ----- Setup -----

    function newGame() {
        hideOverlay();
        clearTimeout(slideTimer);
        finishSlide = null;
        tilesEl.replaceChildren();
        grid = Array(SIZE * SIZE).fill(null);
        score = 0;
        won = false;
        over = false;
        spawnTile();
        spawnTile();
        updateScore();
        save();
    }

    function start() {
        for (let i = 0; i < SIZE * SIZE; i++) {
            const cell = document.createElement('div');
            cell.className = 'cell';
            cellsEl.append(cell);
        }

        const saved = load();
        best = Number.isInteger(saved.best) ? saved.best : 0;
        if (!isValidBoard(saved.cells)) {
            newGame();
            return;
        }
        grid = saved.cells.map((value, i) => (value ? createTile(value, i) : null));
        score = Number.isInteger(saved.score) ? saved.score : 0;
        won = Boolean(saved.won);
        over = !canMove();
        updateScore();
        if (over) {
            showOverlay();
        }
    }

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey) {
            return;
        }
        if (event.key === 'Escape' && overlayEl.classList.contains('visible')) {
            hideOverlay();
            return;
        }
        const direction = KEYS[event.code];
        if (direction) {
            event.preventDefault();
            if (!event.repeat) {
                move(direction);
            }
        }
    });

    // One move per swipe, made as soon as the finger has travelled far enough.
    let swipe = null;

    boardEl.addEventListener('pointerdown', (event) => {
        if (event.isPrimary && event.button === 0) {
            swipe = { x: event.clientX, y: event.clientY };
            boardEl.setPointerCapture(event.pointerId);
        }
    });

    boardEl.addEventListener('pointermove', (event) => {
        if (!swipe || !event.isPrimary) {
            return;
        }
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) {
            return;
        }
        swipe = null;
        if (Math.abs(dx) > Math.abs(dy)) {
            move(dx > 0 ? 'right' : 'left');
        } else {
            move(dy > 0 ? 'down' : 'up');
        }
    });

    for (const type of ['pointerup', 'pointercancel']) {
        boardEl.addEventListener(type, () => {
            swipe = null;
        });
    }

    document.getElementById('new-game').addEventListener('click', newGame);
    overlayNewGameEl.addEventListener('click', newGame);
    keepPlayingEl.addEventListener('click', hideOverlay);
    overlayEl.addEventListener('click', (event) => {
        if (event.target === overlayEl) {
            hideOverlay();
        }
    });

    start();
})();
