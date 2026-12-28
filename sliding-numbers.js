(() => {
    'use strict';

    const NAME = 'sliding-numbers';
    const SIZES = [3, 4, 5];
    const POPUP_DELAY_MS = 500;

    // The direction a tile slides, as [row, column] steps.
    const KEYS = {
        ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
        KeyW: [-1, 0], KeyS: [1, 0], KeyA: [0, -1], KeyD: [0, 1],
    };

    const boardEl = document.getElementById('board');
    const tilesEl = document.getElementById('tiles');
    const movesEl = document.getElementById('moves');
    const bestEl = document.getElementById('best');
    const levelEl = document.getElementById('level');
    const timer = GameHub.createTimer(document.getElementById('time'), save);

    let size = 4;
    // Row-major tile numbers, with 0 for the gap.
    let cells = [];
    let tileEls = [];
    let moves = 0;
    let solved = false;
    // Fewest moves for each size.
    let best = {};

    // ----- Rules -----

    function isSolved(board) {
        return board.every((number, i) => number === (i + 1) % board.length);
    }

    // With the gap in the last cell, a board can be solved only if it has an
    // even number of inversions, whatever its size.
    function isSolvable(numbers) {
        let inversions = 0;
        for (let i = 0; i < numbers.length; i++) {
            for (let j = i + 1; j < numbers.length; j++) {
                if (numbers[i] > numbers[j]) {
                    inversions++;
                }
            }
        }
        return inversions % 2 === 0;
    }

    function shuffledBoard() {
        const numbers = Array.from({ length: size * size - 1 }, (_, i) => i + 1);
        do {
            for (let i = numbers.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
            }
            if (!isSolvable(numbers)) {
                [numbers[0], numbers[1]] = [numbers[1], numbers[0]];
            }
        } while (isSolved([...numbers, 0]));
        return [...numbers, 0];
    }

    // Slides the tile at index, and any between it and the gap, toward the gap.
    function slideFrom(index) {
        const gap = cells.indexOf(0);
        const sameRow = Math.floor(index / size) === Math.floor(gap / size);
        const sameCol = index % size === gap % size;
        if (solved || GameHub.isPopupOpen() || index === gap || (!sameRow && !sameCol)) {
            return;
        }

        const step = (sameRow ? 1 : size) * Math.sign(index - gap);
        for (let i = gap; i !== index; i += step) {
            cells[i] = cells[i + step];
            moves++;
        }
        cells[index] = 0;
        timer.start();
        solved = isSolved(cells);
        draw();
        if (solved) {
            finish();
        }
        save();
    }

    function slideToward([rowStep, colStep]) {
        const gap = cells.indexOf(0);
        const row = Math.floor(gap / size) - rowStep;
        const col = (gap % size) - colStep;
        if (row >= 0 && row < size && col >= 0 && col < size) {
            slideFrom(row * size + col);
        }
    }

    function finish() {
        timer.stop();
        const isBest = !best[size] || moves < best[size];
        if (isBest) {
            best[size] = moves;
        }
        drawScore();
        const time = GameHub.formatTime(timer.seconds());
        GameHub.showPopup({
            title: 'Solved!',
            message: `You took ${moves} moves and ${time}.${isBest ? ' That is your best yet!' : ''}`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    // ----- Drawing -----

    function buildTiles() {
        boardEl.style.setProperty('--size', size);
        tileEls = [];
        for (let number = 1; number < size * size; number++) {
            const el = document.createElement('div');
            el.className = 'tile';
            el.dataset.number = number;
            const face = document.createElement('div');
            face.className = 'tile-face';
            face.textContent = number;
            el.append(face);
            tileEls[number] = el;
        }
    }

    function draw() {
        cells.forEach((number, i) => {
            if (number) {
                const el = tileEls[number];
                el.style.setProperty('--row', Math.floor(i / size));
                el.style.setProperty('--col', i % size);
                el.classList.toggle('placed', number === i + 1);
            }
        });
        drawScore();
    }

    function drawScore() {
        movesEl.textContent = moves;
        bestEl.textContent = best[size] || '-';
    }

    // ----- Setup -----

    function save() {
        GameHub.save(NAME, { size, cells, moves, seconds: timer.seconds(), best });
    }

    function showBoard(board) {
        cells = board;
        solved = isSolved(cells);
        levelEl.value = size;
        buildTiles();
        draw();
        // Added after they are placed, so they don't slide in from the corner.
        tilesEl.replaceChildren(...tileEls.slice(1));
    }

    function newGame() {
        GameHub.hidePopup();
        moves = 0;
        timer.reset();
        showBoard(shuffledBoard());
        save();
    }

    function isValidBoard(board) {
        return Array.isArray(board)
            && board.length === size * size
            && board.every((_, i) => board.includes(i));
    }

    function start() {
        const saved = GameHub.load(NAME);
        best = saved.best || {};
        size = SIZES.includes(saved.size) ? saved.size : 4;
        if (!isValidBoard(saved.cells) || isSolved(saved.cells)) {
            newGame();
            return;
        }
        moves = saved.moves || 0;
        timer.reset(saved.seconds || 0);
        showBoard(saved.cells);
    }

    // Reacts on touch rather than on release, so taps and swipes both work.
    boardEl.addEventListener('pointerdown', (event) => {
        const el = event.target.closest('.tile');
        if (el && event.isPrimary && event.button === 0) {
            slideFrom(cells.indexOf(Number(el.dataset.number)));
        }
    });

    document.addEventListener('keydown', (event) => {
        const direction = KEYS[event.code];
        if (!direction || event.ctrlKey || event.altKey || event.metaKey || event.target === levelEl) {
            return;
        }
        event.preventDefault();
        slideToward(direction);
    });

    levelEl.addEventListener('change', () => {
        size = Number(levelEl.value);
        levelEl.blur();
        newGame();
    });

    document.getElementById('new-game').addEventListener('click', newGame);

    start();
})();
