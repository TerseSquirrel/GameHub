(() => {
    'use strict';

    const NAME = 'matching-pairs';
    const LEVELS = {
        easy: { cols: 4, rows: 3 },
        medium: { cols: 5, rows: 4 },
        hard: { cols: 6, rows: 6 },
    };
    const SYMBOLS = [
        '🐶', '🐱', '🐸', '🐵', '🐷', '🐼', '🐙', '🐢', '🐝', '🍎', '🍋', '🍇', '🍉', '🌵', '🌻',
        '🍄', '⭐', '🌙', '🔥', '🎈', '🎁', '🔔', '⚽', '🚗', '🚀', '🎸', '👑', '💎',
    ];
    const MISMATCH_MS = 1000;
    const POPUP_DELAY_MS = 700;

    const boardEl = document.getElementById('board');
    const movesEl = document.getElementById('moves');
    const bestEl = document.getElementById('best');
    const levelEl = document.getElementById('level');
    const timer = GameHub.createTimer(document.getElementById('time'), save);

    let level = 'easy';
    // Each card is { symbol, matched, el }.
    let cards = [];
    // The one or two unmatched cards that are face up.
    let turned = [];
    let hideTimer = 0;
    let moves = 0;
    // Fewest moves for each level.
    let best = {};

    // ----- Rules -----

    function shuffle(items) {
        for (let i = items.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [items[i], items[j]] = [items[j], items[i]];
        }
        return items;
    }

    function turnOver(card) {
        if (GameHub.isPopupOpen() || card.matched || (turned.length === 1 && turned[0] === card)) {
            return;
        }
        // Two wrong cards are still showing: turn them back without waiting.
        if (turned.length === 2) {
            const wasShowing = turned.includes(card);
            hideTurned();
            if (wasShowing) {
                return;
            }
        }

        timer.start();
        turned.push(card);
        if (turned.length === 2) {
            moves++;
            const [first, second] = turned;
            if (first.symbol === second.symbol) {
                first.matched = true;
                second.matched = true;
                turned = [];
                drawCard(first);
            } else {
                hideTimer = setTimeout(hideTurned, MISMATCH_MS);
            }
        }
        drawCard(card);
        drawScore();
        if (cards.every(({ matched }) => matched)) {
            finish();
        }
        save();
    }

    function hideTurned() {
        clearTimeout(hideTimer);
        const hidden = turned;
        turned = [];
        hidden.forEach(drawCard);
    }

    function finish() {
        timer.stop();
        const isBest = !best[level] || moves < best[level];
        if (isBest) {
            best[level] = moves;
        }
        drawScore();
        const time = GameHub.formatTime(timer.seconds());
        GameHub.showPopup({
            title: 'You Win!',
            message: `You found every pair in ${moves} moves and ${time}.${isBest ? ' That is your best yet!' : ''}`,
            buttons: [{ label: 'New Game', onClick: newGame }],
            delay: POPUP_DELAY_MS,
        });
    }

    // ----- Drawing -----

    function createCard({ symbol, matched }) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'card';
        el.innerHTML = `
            <span class="card-inner" aria-hidden="true">
                <span class="card-back"></span>
                <span class="card-front">${symbol}</span>
            </span>`;
        const card = { symbol, matched, el };
        el.addEventListener('click', () => turnOver(card));
        return card;
    }

    function drawCard(card) {
        const { symbol, matched, el } = card;
        const up = matched || turned.includes(card);
        el.classList.toggle('up', up);
        el.classList.toggle('matched', matched);
        const state = matched ? `${symbol}, matched` : up ? symbol : 'face down';
        el.setAttribute('aria-label', `Card ${cards.indexOf(card) + 1}, ${state}`);
    }

    function drawScore() {
        movesEl.textContent = moves;
        bestEl.textContent = best[level] || '-';
    }

    // ----- Setup -----

    function save() {
        GameHub.save(NAME, {
            level,
            cards: cards.map(({ symbol, matched }) => ({ symbol, matched })),
            moves,
            seconds: timer.seconds(),
            best,
        });
    }

    function deal(deck) {
        const { cols, rows } = LEVELS[level];
        clearTimeout(hideTimer);
        turned = [];
        cards = deck.map(createCard);
        cards.forEach(drawCard);
        levelEl.value = level;
        boardEl.style.setProperty('--cols', cols);
        boardEl.style.setProperty('--rows', rows);
        boardEl.replaceChildren(...cards.map(({ el }) => el));
        drawScore();
    }

    function newGame() {
        GameHub.hidePopup();
        const { cols, rows } = LEVELS[level];
        const symbols = shuffle([...SYMBOLS]).slice(0, (cols * rows) / 2);
        moves = 0;
        timer.reset();
        deal(shuffle([...symbols, ...symbols]).map((symbol) => ({ symbol, matched: false })));
        save();
    }

    function isValidDeck(deck) {
        const { cols, rows } = LEVELS[level];
        return Array.isArray(deck)
            && deck.length === cols * rows
            && deck.every(({ symbol }) => SYMBOLS.includes(symbol)
                && deck.filter((other) => other.symbol === symbol).length === 2);
    }

    function start() {
        const saved = GameHub.load(NAME);
        best = saved.best || {};
        level = Object.keys(LEVELS).includes(saved.level) ? saved.level : 'easy';
        if (!isValidDeck(saved.cards) || saved.cards.every(({ matched }) => matched)) {
            newGame();
            return;
        }
        moves = saved.moves || 0;
        timer.reset(saved.seconds || 0);
        deal(saved.cards);
    }

    // Arrow keys move between cards. Enter and Space turn the focused one over.
    boardEl.addEventListener('keydown', (event) => {
        const { cols } = LEVELS[level];
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[event.key];
        if (step) {
            event.preventDefault();
            const next = cards[cards.findIndex(({ el }) => el === document.activeElement) + step];
            if (next) {
                next.el.focus();
            }
        }
    });

    levelEl.addEventListener('change', () => {
        level = levelEl.value;
        newGame();
    });

    document.getElementById('new-game').addEventListener('click', newGame);

    start();
})();
