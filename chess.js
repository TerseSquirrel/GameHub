(() => {
    'use strict';

    const Rules = globalThis.ChessRules;
    const SIZE = 8;
    const SLIDE_MS = 180;
    // How far a press moves before it counts as dragging the piece.
    const DRAG_PX = 8;
    const COMPUTER_SCRIPT = 'chess-computer.js?v=2';

    const NAMES = {
        p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king',
    };
    const PROMOTIONS = [['q', 'Queen'], ['n', 'Knight'], ['r', 'Rook'], ['b', 'Bishop']];

    const BASE = '<path d="M22 90v-6q0-7 7-7h42q7 0 7 7v6z"/>';
    const COLLAR = '<rect x="32" y="58" width="36" height="9" rx="4.5"/>';
    const SHAPES = {
        p: `<path d="M37 77q8-12 7-26h12q-1 14 7 26z"/><circle cx="50" cy="33" r="14"/>
            <rect x="34" y="46" width="32" height="8" rx="4"/>${BASE}`,
        r: `<path d="M34 77l3-37h26l3 37z"/>${BASE}
            <path d="M27 17h12v8h6v-8h10v8h6v-8h12v19q0 6-6 6H33q-6 0-6-6z"/>`,
        n: `<path d="M34 77c-1-15 14-19 14-31l-11 5q-9 5-13-2l-2-6q9-9 14-18V12l11 8c21 3 29 27 24 57z"/>
            <circle class="eye" cx="42" cy="32" r="3.5"/>
            <path class="detail" d="M57 32q9 12 6 32"/>${BASE}`,
        b: `<path d="M41 66h18l6 11H35z"/><circle cx="50" cy="14" r="5.5"/>
            <path d="M50 20c20 13 22 29 11 40H39c-11-11-9-27 11-40z"/>
            <path class="detail" d="M58 32 48 44"/>${COLLAR}${BASE}`,
        q: `<path d="M38 66h24l7 11H31z"/><path d="M21 29l12 31h34l12-31-16 15-13-24-13 24z"/>
            <circle cx="20" cy="26" r="5.5"/><circle cx="50" cy="16" r="5.5"/>
            <circle cx="80" cy="26" r="5.5"/>${COLLAR}${BASE}`,
        k: `<path d="M38 66h24l7 11H31z"/><path d="M46 8h8v7h8v8h-8v12h-8V23h-8v-8h8z"/>
            <path d="M50 38c8-10 30-9 29 7-1 8-10 10-12 16H33c-2-6-11-8-12-16-1-16 21-17 29-7z"/>
            ${COLLAR}${BASE}`,
    };

    const squaresEl = document.getElementById('squares');
    const offerEl = document.getElementById('offer-draw');
    const helpEl = document.getElementById('help');
    const stillness = matchMedia('(prefers-reduced-motion: reduce)');

    let info = null;
    // The allowed moves, when it's this device's turn.
    let moves = [];
    let selected = null;
    let isOffering = false;
    let drag = null;
    // The move just made by dragging, which has no need to slide as well.
    let dropped = null;

    const isWhite = (letter) => letter !== letter.toLowerCase();
    const sideName = (view, seat) => (seat === view.starter ? 'White' : 'Black');

    // ----- Computer player -----

    let worker = null;
    let useWorker = typeof Worker === 'function';
    // Goes up with every request, and only the newest one matters.
    let request = 0;
    let loading = null;

    async function chooseMove(state, seat, level) {
        const id = ++request;
        if (useWorker) {
            try {
                return await askWorker({ id, state, level });
            } catch {
                // Such as a page opened straight from a file.
                useWorker = false;
                worker?.terminate();
            }
        }
        loading ??= loadScript(COMPUTER_SCRIPT);
        await loading;
        return globalThis.ChessComputer.chooseMoveSlowly(state, level, () => id !== request);
    }

    function askWorker(message) {
        return new Promise((resolve, reject) => {
            worker ??= new Worker(COMPUTER_SCRIPT);
            worker.addEventListener('error', reject, { once: true });
            worker.addEventListener('message', function listen({ data }) {
                if (data.id === message.id) {
                    worker.removeEventListener('message', listen);
                    worker.removeEventListener('error', reject);
                    resolve(data.move);
                }
            });
            worker.postMessage(message);
        });
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = src;
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
        });
    }

    // ----- Drawing -----
    // Players see their own pieces at the bottom, so a square's place on the
    // screen depends on who is looking.

    const isFlipped = () => info.viewer !== info.view.starter;
    const placeOf = (square) => (isFlipped() ? SIZE * SIZE - 1 - square : square);
    const squareName = (square) => 'abcdefgh'[square % SIZE] + (SIZE - Math.floor(square / SIZE));

    const squareEls = Array.from({ length: SIZE * SIZE }, (_, place) => {
        const square = document.createElement('button');
        square.type = 'button';
        const isDark = (Math.floor(place / SIZE) + place) % 2;
        square.className = `square ${isDark ? 'dark' : 'light'}`;
        square.dataset.piece = '.';
        square.tabIndex = place === 0 ? 0 : -1;
        squaresEl.append(square);
        return square;
    });

    function draw(next) {
        const before = info;
        info = next;
        const { view, canPlay, result } = info;
        const isNew = before?.view.board !== view.board || before.view.turn !== view.turn;
        moves = canPlay ? Rules.legalMoves(view) : [];
        if (isNew || !canPlay) {
            selected = null;
            drag = null;
            isOffering = false;
        }
        const targets = moves.filter(({ from }) => from === selected).map(({ to }) => to);
        const inCheck = Rules.isCheck(view);

        for (let square = 0; square < view.board.length; square++) {
            const place = placeOf(square);
            const el = squareEls[place];
            const letter = view.board[square];
            drawPiece(el, letter);
            const isOwn = isMine(square);
            const isTarget = targets.includes(square);
            const isLast = view.last?.from === square || view.last?.to === square;
            const isKing = letter.toLowerCase() === 'k' && isWhite(letter) === isWhiteNext(view);
            el.classList.toggle('own', isOwn);
            el.classList.toggle('selected', square === selected);
            el.classList.toggle('target', isTarget);
            el.classList.toggle('taken', isTarget && letter !== '.');
            el.classList.toggle('last', isLast);
            el.classList.toggle('check', isKing && inCheck);
            const name = squareName(square);
            el.dataset.row = place % SIZE ? '' : name[1];
            el.dataset.column = place < SIZE * (SIZE - 1) ? '' : name[0];
            el.setAttribute('aria-label', [
                name,
                letter === '.' ? 'empty' : `${isWhite(letter) ? 'white' : 'black'} ${NAMES[letter.toLowerCase()]}`,
                square === selected && 'picked up',
                isTarget && (isOwn ? 'can castle with this' : 'can move here'),
                isKing && inCheck && 'in check',
                isLast && 'last move',
            ].filter(Boolean).join(', '));
        }
        if (before && isNew) {
            slideLastMove();
        }
        drawOffer(result);
        const help = view.homes ? 'To castle, tap your king and then your rook.'
            : 'Tap a piece, then a marked square. Trap the king.';
        if (helpEl.textContent !== help) {
            helpEl.textContent = help;
        }
    }

    const isWhiteNext = (view) => view.turn === view.starter;

    // Whether there is a piece on the square that can be picked up now.
    function isMine(square) {
        const letter = info.view.board[square];
        return info.canPlay && letter !== '.' && isWhite(letter) === isWhiteNext(info.view);
    }

    function drawPiece(el, letter) {
        if (el.dataset.piece !== letter) {
            el.dataset.piece = letter;
            el.innerHTML = letter === '.' ? '' : `<svg class="piece ${isWhite(letter) ? 'white' : 'black'}"
                viewBox="6 5 88 88" aria-hidden="true">${SHAPES[letter.toLowerCase()]}</svg>`;
        }
        const piece = el.firstElementChild;
        if (piece && piece !== drag?.piece) {
            piece.style.transform = '';
            piece.classList.remove('dragged');
        }
    }

    function slideLastMove() {
        const { last } = info.view;
        const wasDropped = last && dropped?.from === last.from && dropped.to === last.to;
        dropped = null;
        if (!last || wasDropped) {
            return;
        }
        slide(last.from, last.to);
        if (last.castled) {
            slide(last.castled.from, last.castled.to);
        }
    }

    function slide(from, to) {
        if (stillness.matches) {
            return;
        }
        const start = placeOf(from);
        const end = placeOf(to);
        const cols = (start % SIZE) - (end % SIZE);
        const rows = Math.floor(start / SIZE) - Math.floor(end / SIZE);
        squareEls[end].firstElementChild?.animate([
            { transform: `translate(${cols * 100}%, ${rows * 100}%)`, zIndex: 2 },
            { transform: 'none', zIndex: 2 },
        ], { duration: SLIDE_MS, easing: 'ease-out' });
    }

    function drawOffer(result) {
        const isOffered = info.view.draw === 'offered' && info.canPlay;
        offerEl.hidden = Boolean(result) || info.isWaiting;
        offerEl.disabled = !info.canPlay;
        offerEl.textContent = isOffered ? 'Accept Draw' : 'Offer Draw';
        offerEl.setAttribute('aria-pressed', isOffering);
    }

    function note({ view, result, canPlay }) {
        if (result) {
            return '';
        }
        const offer = isOffering ? 'Now move to offer a draw.'
            : view.draw === 'offered' ? 'Draw offered.'
                : view.draw === 'declined' && canPlay ? 'Draw declined.' : '';
        return [Rules.isCheck(view) && 'Check!', offer].filter(Boolean).join(' ');
    }

    // ----- Input -----

    // Returns whether that made a move.
    function choose(square) {
        const options = moves.filter(({ from, to }) => from === selected && to === square);
        if (options.length === 1) {
            move(options[0]);
            return true;
        }
        if (options.length) {
            askPromotion(options[0]);
        } else {
            select(isMine(square) && square !== selected ? square : null);
        }
        return false;
    }

    function select(square) {
        selected = square;
        versus.redraw();
    }

    function move({ from, to, promotion }) {
        versus.play({
            from, to, ...(promotion && { promotion }), ...(isOffering && { offerDraw: true }),
        });
    }

    function askPromotion({ from, to }) {
        GameHub.showPopup({
            title: 'Promote',
            message: 'What should your pawn become?',
            buttons: PROMOTIONS.map(([promotion, label]) => ({
                label, onClick: () => move({ from, to, promotion }),
            })),
        });
    }

    offerEl.addEventListener('click', () => {
        if (info.view.draw === 'offered') {
            versus.play('accept-draw');
        } else {
            isOffering = !isOffering;
            versus.redraw();
        }
    });

    const squareAt = (el) => {
        const place = squareEls.indexOf(el?.closest('.square'));
        return place < 0 ? null : placeOf(place);
    };

    squaresEl.addEventListener('click', (event) => {
        // Letting go after a drag can also count as a click.
        const square = squareAt(event.target);
        if (square !== null && !drag?.isMoving) {
            setTabStop(placeOf(square));
            choose(square);
        }
        drag = null;
    });

    squaresEl.addEventListener('pointerdown', (event) => {
        const square = squareAt(event.target);
        drag = null;
        if (event.isPrimary && event.button === 0 && square !== null && isMine(square)) {
            drag = {
                square, id: event.pointerId, x: event.clientX, y: event.clientY, isMoving: false,
            };
        }
    });

    window.addEventListener('pointermove', (event) => {
        if (!drag || drag.isDone || event.pointerId !== drag.id) {
            return;
        }
        const x = event.clientX - drag.x;
        const y = event.clientY - drag.y;
        if (!drag.isMoving && Math.hypot(x, y) > DRAG_PX) {
            drag.isMoving = true;
            drag.piece = squareEls[placeOf(drag.square)].firstElementChild;
            drag.piece.classList.add('dragged');
            select(drag.square);
        }
        if (drag.isMoving) {
            drag.piece.style.transform = `translate(${x}px, ${y}px)`;
        }
    });

    function endDrag(event) {
        if (!drag?.isMoving || drag.isDone || event.pointerId !== drag.id) {
            return;
        }
        const target = event.type === 'pointerup'
            ? squareAt(document.elementFromPoint(event.clientX, event.clientY)) : null;
        const { square } = drag;
        // Stays set until the click that may follow.
        drag.isDone = true;
        drag.piece = null;
        dropped = { from: square, to: target };
        // After a move, the piece stays where it was dropped until the next draw.
        // Online, that is when the room answers.
        if (target === null || target === square || !choose(target)) {
            dropped = null;
            select(square);
        }
    }
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    // Tab goes to the board once, and arrow keys move around it.
    function setTabStop(place) {
        squareEls.forEach((el, i) => {
            el.tabIndex = i === place ? 0 : -1;
        });
    }

    squaresEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const place = squareEls.indexOf(document.activeElement);
        if (event.key === 'Escape') {
            select(null);
        }
        if (!step || place < 0) {
            return;
        }
        event.preventDefault();
        const row = Math.floor(place / SIZE) + step[0];
        const col = (place % SIZE) + step[1];
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
            setTabStop(row * SIZE + col);
            squareEls[row * SIZE + col].focus();
        }
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;
    const isSquare = (value) => Number.isInteger(value) && value >= 0 && value < SIZE * SIZE;

    function isValidState(state) {
        const {
            board, starter, turn, castling, ep, quiet, history, last, draw: offer, homes = [4, 0, 7],
        } = state;
        const [king, left, right] = homes;
        const key = `${board} ${turn === starter ? 1 : -1} ${castling} ${ep}`;
        const castles = [
            [1, 'K', 'R', 56, right], [2, 'K', 'R', 56, left],
            [4, 'k', 'r', 0, right], [8, 'k', 'r', 0, left],
        ];
        const pawn = turn === starter ? { row: 2, behind: 8, letter: 'p' }
            : { row: 5, behind: -8, letter: 'P' };
        return isSeat(starter) && isSeat(turn)
            && Number.isInteger(quiet) && quiet >= 0 && quiet <= 100
            && history.length <= quiet + 1 && history.at(-1) === key
            && history.every((item) => /^(?!.{0,7}p)(?!.{56,63}p)[.pnbrqk]{64} -?1 (\d|1[0-5]) (-1|\d\d?)$/i.test(item))
            && board.split('K').length === 2 && board.split('k').length === 2
            && homes.length === 3 && homes.every(Number.isInteger)
            && left >= 0 && left < king && king < right && right < SIZE
            && castles.every(([bit, kingLetter, rookLetter, row, rook]) => !(castling & bit)
                || (board[row + king] === kingLetter && board[row + rook] === rookLetter))
            && (ep === -1 || (isSquare(ep) && Math.floor(ep / SIZE) === pawn.row
                && board[ep] === '.' && board[ep + pawn.behind] === pawn.letter))
            && (last === null || (isSquare(last.from) && isSquare(last.to)
                && (!last.castled || (isSquare(last.castled.from) && isSquare(last.castled.to)))))
            && ['', 'offered', 'declined', 'agreed'].includes(offer);
    }

    function hear(before, { view, result, viewer, mode }) {
        const countOf = ({ board }) => board.replaceAll('.', '').length;
        const isOffered = view.draw === 'offered';
        if (countOf(view) < countOf(before.view)) {
            const isMine = mode !== 'local' && before.view.turn !== viewer;
            (isMine ? Sound.lost : Sound.capture)();
        } else if (view.board !== before.view.board) {
            Sound.place(view.last?.castled ? 2 : 1);
        }
        if (!result && (Rules.isCheck(view) || isOffered)) {
            Sound.alert();
        }
    }

    const versus = Versus.createGame({
        name: 'chess',
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName,
        note,
        hear,
        isLong: ({ view }) => Boolean(view.last),
    });
})();
