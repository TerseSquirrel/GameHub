(() => {
    'use strict';

    const Rules = globalThis.CrosswordTilesRules;
    const {
        SIZE, SQUARES, CENTER, EMPTY, BLANK, RACK_SIZE, bonusOf, rowOf, colOf, valueOf,
    } = Rules;
    const COMPUTER_SCRIPT = 'crossword-tiles-computer.js?v=1';

    // Squares smaller than this many pixels are hard to tap, so the board is
    // zoomed until they are ZOOMED_SQUARE.
    const SMALL_SQUARE = 27;
    const ZOOMED_SQUARE = 38;
    const DRAG_START = 6;
    // A tile held by a finger is shown above it, where it can be seen.
    const FINGER_LIFT = 36;

    const BONUS_NAMES = {
        '2l': 'double letter', '3l': 'triple letter', '2w': 'double word', '3w': 'triple word',
    };

    const byId = (id) => document.getElementById(id);
    const windowEl = byId('window');
    const sheetEl = byId('sheet');
    const rackEl = byId('rack');
    const hintEl = byId('hint');
    const zoomEl = byId('zoom');
    const playEl = byId('play');
    const shuffleEl = byId('shuffle');
    const swapEl = byId('swap');
    const passEl = byId('pass');
    const bagEl = byId('bag');
    const chooserEl = byId('chooser');

    const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
    const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
    const tileName = (letter) => (letter === BLANK ? 'Blank'
        : `${letter.toUpperCase()}, ${plural(valueOf(letter), 'point')}`);

    // ----- Computer player -----

    let worker = null;
    let useWorker = typeof Worker === 'function';
    let request = 0;
    let loading = null;

    async function chooseMove(view, seat, level) {
        if (useWorker) {
            try {
                return await askWorker({
                    id: ++request, view, seat, level,
                });
            } catch {
                // Such as a page opened straight from a file.
                useWorker = false;
                worker?.terminate();
            }
        }
        loading ??= loadScript(COMPUTER_SCRIPT);
        await loading;
        return globalThis.CrosswordTilesComputer.chooseMove(view, seat, level);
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

    // ----- Page state -----

    let info = null;
    // This player's tiles, in the order they are shown: { letter, square, as, order }.
    // square is where it is laid, or null, as is the letter chosen for a blank,
    // and order says which was laid last.
    let tiles = [];
    let laidCount = 0;
    // Where typed or tapped letters go: { square, isDown }.
    let caret = null;
    // The tile tapped in the rack, waiting for a square.
    let picked = null;
    // The tiles to swap, while choosing them.
    let swapping = null;
    // A blank that needs a letter: { tile, square }.
    let choosing = null;
    let refusal = '';
    // A move is on its way to the room.
    let isSending = false;

    const isLaid = (tile) => tile.square !== null;
    const tileAt = (square) => tiles.find((tile) => tile.square === square);
    const isOpen = (square) => info.view.board[square] === EMPTY && !tileAt(square);
    const placements = () => tiles.filter(isLaid).map(
        ({ letter, square, as }) => [square, letter === BLANK ? as.toUpperCase() : letter]);

    function recall(tile) {
        tile.square = null;
        tile.as = null;
    }

    // Keeps the player's own order, and any tiles laid out while waiting.
    function syncTiles(isNewHolder) {
        const { view, viewer } = info;
        let rack = view.racks[viewer] ?? '';
        const kept = tiles.filter((tile) => {
            const left = Rules.takeFrom(rack, tile.letter);
            rack = left ?? rack;
            return left !== null;
        });
        tiles = [...kept, ...[...rack].map((letter) => (
            { letter, square: null, as: null, order: 0 }))];
        tiles.filter((tile) => isLaid(tile)
            && (isNewHolder || info.result || view.board[tile.square] !== EMPTY)).forEach(recall);
        if (!tiles.includes(picked)) {
            picked = null;
        }
    }

    // ----- Drawing -----

    const squareEls = Array.from({ length: SQUARES }, (_, square) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.square = square;
        el.dataset.bonus = bonusOf[square];
        sheetEl.append(el);
        return el;
    });

    const tileEls = Array.from({ length: RACK_SIZE }, (_, index) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'rack-tile';
        el.dataset.index = index;
        rackEl.append(el);
        return el;
    });

    function setTile(el, letter, value) {
        const valueEl = document.createElement('span');
        valueEl.className = 'value';
        valueEl.textContent = value || '';
        el.replaceChildren(letter.toUpperCase(), valueEl);
    }

    function drawSquare(el, square) {
        const { board, last } = info.view;
        const mine = tileAt(square);
        const letter = mine ? mine.as ?? mine.letter : board[square];
        const hasTile = letter !== EMPTY;
        const isBlank = mine ? mine.letter === BLANK : hasTile && letter < 'a';
        const isCaret = !hasTile && caret?.square === square;
        const isStart = square === CENTER && !hasTile;
        const isLatest = Boolean(last?.squares?.includes(square));
        const key = [letter, isBlank, Boolean(mine), isLatest, isCaret, isCaret && caret.isDown].join();
        if (el.dataset.key !== key) {
            el.dataset.key = key;
            el.className = 'square';
            el.classList.toggle('tile-on', hasTile);
            el.classList.toggle('mine', Boolean(mine));
            el.classList.toggle('blank', isBlank);
            el.classList.toggle('latest', isLatest);
            el.classList.toggle('start', isStart);
            el.classList.toggle('caret', isCaret);
            if (hasTile) {
                setTile(el, letter, isBlank ? 0 : valueOf(letter));
            } else {
                el.textContent = isCaret ? (caret.isDown ? '↓' : '→')
                    : isStart ? '★' : bonusOf[square].toUpperCase();
            }
            const what = hasTile
                ? `${mine ? 'your ' : ''}${letter.toUpperCase()}${isBlank ? ', blank' : ''}`
                : isStart ? 'start' : BONUS_NAMES[bonusOf[square]] ?? 'empty';
            el.setAttribute('aria-label',
                `Row ${rowOf(square) + 1}, column ${colOf(square) + 1}: ${what}`);
        }
        el.tabIndex = square === (caret?.square ?? CENTER) ? 0 : -1;
    }

    function drawRack() {
        tileEls.forEach((el, index) => {
            const tile = tiles[index];
            el.hidden = !tile;
            if (!tile) {
                return;
            }
            const isPicked = swapping ? swapping.has(tile) : picked === tile;
            setTile(el, tile.letter === BLANK ? '' : tile.letter, valueOf(tile.letter));
            el.classList.toggle('used', isLaid(tile));
            el.classList.toggle('picked', isPicked);
            el.setAttribute('aria-label',
                `${tileName(tile.letter)}${isLaid(tile) ? ', on the board' : ''}`);
            el.setAttribute('aria-pressed', isPicked);
        });
    }

    function describePlay(found, count) {
        const words = found.words.map(({ word }) => word.toUpperCase()).join(' + ');
        const bonus = count === RACK_SIZE
            ? `, with ${Rules.FULL_RACK_BONUS} for all seven tiles` : '';
        return `${words}: ${plural(found.score, 'point')}${bonus}`;
    }

    function describeSwap({ bagCount }) {
        const most = bagCount < RACK_SIZE ? `, up to ${bagCount}` : '';
        return `Tap the tiles to swap${most}. It takes your turn.`;
    }

    function drawControls() {
        const { view, result, canPlay } = info;
        const laid = placements();
        const found = laid.length ? Rules.check(view.board, laid) : null;
        const canAct = canPlay && !isSending;
        if (swapping) {
            playEl.textContent = `Swap ${swapping.size || ''}`;
            playEl.disabled = !canAct || !swapping.size;
        } else {
            playEl.textContent = found?.words ? `Play ${found.score}` : 'Play';
            playEl.disabled = !canAct || !laid.length;
        }
        shuffleEl.textContent = laid.length ? 'Recall' : 'Shuffle';
        shuffleEl.disabled = Boolean(swapping || result);
        swapEl.textContent = swapping ? 'Cancel' : 'Swap';
        swapEl.disabled = !swapping && (!canAct || view.bagCount === 0);
        passEl.disabled = !canAct || Boolean(swapping);
        const text = refusal || (result ? ''
            : swapping ? describeSwap(view)
                : found ? found.error ?? describePlay(found, laid.length)
                    : caret ? `Tap your tiles in order. Tap the arrow to go ${caret.isDown ? 'across' : 'down'}.`
                        : picked ? 'Tap a square for that tile.'
                            : 'Tap a square and then your tiles, or drag them there.');
        if (hintEl.textContent !== text) {
            hintEl.textContent = text;
        }
        hintEl.classList.toggle('bad', Boolean(refusal));
        bagEl.innerHTML = '<span></span><span>in bag</span>';
        bagEl.firstChild.textContent = view.bagCount;
        chooserEl.hidden = !choosing;
    }

    function redraw() {
        squareEls.forEach(drawSquare);
        drawRack();
        drawControls();
        drawZoom();
    }

    function draw(next) {
        const before = info;
        info = next;
        isSending = false;
        const { view, viewer, mode } = info;
        const isNewHolder = !before || before.viewer !== viewer || before.mode !== mode;
        const isNewBoard = before?.view.board !== view.board;
        if (isNewHolder || isNewBoard || !info.canPlay) {
            swapping = null;
            choosing = null;
        }
        if (isNewHolder) {
            caret = null;
            picked = null;
        }
        if (isNewHolder || isNewBoard) {
            refusal = '';
        }
        syncTiles(isNewHolder);
        if (caret && !isOpen(caret.square)) {
            caret = null;
        }
        if (isNewBoard && !caret && !tiles.some(isLaid)) {
            zoomOut();
        }
        redraw();
    }

    function describe({ view, names, result, canPlay }) {
        return result ? undefined
            : canPlay ? (view.last ? 'Your turn.' : 'Your turn. Cover the star.')
                : `${names[view.turn]}'s turn.`;
    }

    // What the last player did.
    function note({ view: { last }, names, result }) {
        if (!last || result) {
            return '';
        }
        const who = names[last.seat];
        return last.words ? `${who} played ${last.words.join(', ').toUpperCase()} for ${last.score}.`
            : last.swapped ? `${who} swapped ${plural(last.swapped, 'tile')}.` : `${who} passed.`;
    }

    // ----- Zooming -----

    // How far the board has been moved, in pixels, and how big it is drawn.
    const zoom = { scale: 1, x: 0, y: 0 };

    const squareSize = () => windowEl.clientWidth / SIZE;
    const canZoom = () => squareSize() > 0 && squareSize() < SMALL_SQUARE;

    function drawZoom() {
        const size = windowEl.clientWidth;
        if (!canZoom()) {
            zoom.scale = 1;
        }
        const room = size - size * zoom.scale;
        zoom.x = clamp(zoom.x, room, 0);
        zoom.y = clamp(zoom.y, room, 0);
        sheetEl.style.transform = zoom.scale === 1 ? ''
            : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
        zoomEl.hidden = !canZoom();
        zoomEl.setAttribute('aria-pressed', zoom.scale > 1);
    }

    // Zooms in with a square in the middle. If it's zoomed in already, moves only
    // as far as it has to.
    function zoomTo(square) {
        if (!canZoom()) {
            return;
        }
        const size = windowEl.clientWidth;
        const wasZoomed = zoom.scale > 1;
        zoom.scale = ZOOMED_SQUARE / squareSize();
        const move = (now, place) => {
            const middle = size / 2 - (place + 0.5) * ZOOMED_SQUARE;
            const slack = size / 2 - ZOOMED_SQUARE * 1.5;
            return wasZoomed ? clamp(now, middle - slack, middle + slack) : middle;
        };
        zoom.x = move(zoom.x, colOf(square));
        zoom.y = move(zoom.y, rowOf(square));
        drawZoom();
    }

    function zoomOut() {
        zoom.scale = 1;
        drawZoom();
    }

    zoomEl.addEventListener('click', () => {
        if (zoom.scale > 1) {
            zoomOut();
        } else {
            const laid = tiles.find(isLaid);
            zoomTo(caret?.square ?? laid?.square ?? info.view.last?.squares?.[0] ?? CENTER);
        }
    });
    new ResizeObserver(drawZoom).observe(windowEl);

    // ----- Laying tiles -----

    function change(action) {
        refusal = '';
        action();
        redraw();
    }

    // To the next open square in the direction of the arrow.
    function moveCaret() {
        const { isDown } = caret;
        const isAtEnd = (square) => (isDown ? rowOf(square) : colOf(square)) === SIZE - 1;
        let { square } = caret;
        do {
            if (isAtEnd(square)) {
                caret = null;
                return;
            }
            square += isDown ? SIZE : 1;
        } while (!isOpen(square));
        caret = { square, isDown };
        zoomTo(square);
    }

    function layTile(tile, square, letter = null) {
        if (info.result || info.view.board[square] !== EMPTY) {
            return;
        }
        if (tile.letter === BLANK && !tile.as && !letter) {
            choosing = { tile, square };
            return;
        }
        const old = tileAt(square);
        if (old && old !== tile) {
            recall(old);
        }
        tile.as = letter ?? tile.as;
        tile.square = square;
        tile.order = ++laidCount;
        picked = null;
        if (caret?.square === square) {
            moveCaret();
        } else {
            caret = null;
            zoomTo(square);
        }
    }

    function tapSquare(square) {
        const mine = tileAt(square);
        if (swapping || info.result) {
            return;
        }
        if (mine) {
            recall(mine);
        } else if (info.view.board[square] !== EMPTY) {
            picked = null;
        } else if (picked) {
            layTile(picked, square);
        } else {
            const isDown = caret?.isDown ?? false;
            caret = { square, isDown: caret?.square === square ? !isDown : isDown };
            zoomTo(square);
        }
    }

    function tapTile(tile) {
        if (!tile || info.result) {
            return;
        }
        if (swapping) {
            if (swapping.has(tile)) {
                swapping.delete(tile);
            } else if (swapping.size < info.view.bagCount) {
                swapping.add(tile);
            }
        } else if (isLaid(tile)) {
            recall(tile);
        } else if (caret) {
            layTile(tile, caret.square);
        } else {
            picked = picked === tile ? null : tile;
        }
    }

    function recallAll() {
        tiles.forEach(recall);
        caret = null;
        zoomOut();
    }

    function recallLast() {
        const last = tiles.filter(isLaid).sort((a, b) => b.order - a.order)[0];
        if (last) {
            caret = { square: last.square, isDown: caret?.isDown ?? false };
            recall(last);
            zoomTo(caret.square);
        }
    }

    // ----- Buttons -----

    function playTiles() {
        const { view, canPlay } = info;
        const laid = placements();
        if (!canPlay || isSending || !laid.length) {
            return;
        }
        const { error, bad } = Rules.check(view.board, laid);
        if (error || bad.length) {
            const words = [...new Set(bad)].map((word) => word.toUpperCase());
            refusal = error ?? `${Party.joinNames(words)} ${
                words.length > 1 ? 'are' : 'is'} not in the dictionary.`;
            redraw();
            return;
        }
        send({ place: laid });
    }

    function send(move) {
        isSending = true;
        refusal = '';
        caret = null;
        redraw();
        party.play(move);
    }

    playEl.addEventListener('click', () => {
        if (swapping) {
            const letters = [...swapping].map(({ letter }) => letter).join('');
            swapping = null;
            send({ swap: letters });
        } else {
            playTiles();
        }
    });

    shuffleEl.addEventListener('click', () => change(() => {
        if (tiles.some(isLaid)) {
            recallAll();
            return;
        }
        for (let i = tiles.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
        }
    }));

    swapEl.addEventListener('click', () => change(() => {
        picked = null;
        recallAll();
        swapping = swapping ? null : new Set();
    }));

    passEl.addEventListener('click', () => GameHub.showPopup({
        title: 'Pass?',
        message: 'You miss this turn.',
        buttons: [{ label: 'Keep Playing' }, {
            label: 'Pass',
            onClick() {
                if (info.canPlay) {
                    tiles.forEach(recall);
                    send({ swap: '' });
                }
            },
        }],
    }));

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules',
        message: 'Lay tiles in one line to make a word that joins the words on the board. Every new '
            + 'word scores the points on its tiles. 2L and 3L squares multiply a letter, 2W and 3W a '
            + `whole word, once each. Using all seven tiles adds ${Rules.FULL_RACK_BONUS}. A blank can `
            + 'be any letter but scores nothing. The game ends when someone runs out of tiles and gets '
            + 'the points everyone else has left, or when everyone passes or swaps twice in a row.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Choosing a letter for a blank -----

    byId('letters').append(...[...'abcdefghijklmnopqrstuvwxyz'].map((letter) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = letter.toUpperCase();
        button.addEventListener('click', () => chooseLetter(letter));
        return button;
    }));

    function chooseLetter(letter) {
        change(() => {
            const { tile, square } = choosing;
            choosing = null;
            if (letter) {
                layTile(tile, square, letter);
            }
        });
    }

    byId('choose-cancel').addEventListener('click', () => chooseLetter(null));

    // ----- Pressing and dragging -----

    // The press in progress: { id, x, y, lift, from, tile, square, isMoving, ghost },
    // where tile is one being dragged. Without one, the board moves.
    let press = null;
    let targetEl = null;

    function squareAt(x, y) {
        const view = windowEl.getBoundingClientRect();
        const sheet = sheetEl.getBoundingClientRect();
        if (x < view.left || x >= view.right || y < view.top || y >= view.bottom) {
            return -1;
        }
        const place = (at, start) => clamp(
            Math.floor(((at - start) / sheet.width) * SIZE), 0, SIZE - 1);
        return place(y, sheet.top) * SIZE + place(x, sheet.left);
    }

    function startPress(event, part) {
        if (press || event.button !== 0) {
            return;
        }
        press = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            isMoving: false,
            lift: event.pointerType === 'touch' ? FINGER_LIFT : 0,
            from: { ...zoom },
            ...part,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    rackEl.addEventListener('pointerdown', (event) => {
        const el = event.target.closest('.rack-tile');
        if (el) {
            startPress(event, { tile: tiles[el.dataset.index], square: null });
        }
    });

    sheetEl.addEventListener('pointerdown', (event) => {
        const square = Number(event.target.closest('.square')?.dataset.square ?? -1);
        if (square >= 0) {
            startPress(event, { tile: tileAt(square) ?? null, square });
        }
    });

    function startMoving() {
        press.isMoving = true;
        const { tile, square } = press;
        if (!tile) {
            sheetEl.classList.add('panning');
        } else if (!swapping && !info.result && (square !== null || !isLaid(tile))) {
            press.ghost = document.createElement('div');
            press.ghost.className = 'ghost';
            press.ghost.textContent = tile.as ?? (tile.letter === BLANK ? '' : tile.letter);
            document.body.append(press.ghost);
        }
    }

    function showTarget(square) {
        targetEl?.classList.remove('target');
        targetEl = square >= 0 && info.view.board[square] === EMPTY ? squareEls[square] : null;
        targetEl?.classList.add('target');
    }

    function movePress(event) {
        if (event.pointerId !== press?.id) {
            return;
        }
        const x = event.clientX - press.x;
        const y = event.clientY - press.y;
        if (!press.isMoving && Math.hypot(x, y) > DRAG_START) {
            startMoving();
        }
        if (press.ghost) {
            const top = event.clientY - press.lift;
            press.ghost.style.transform = `translate(${event.clientX - 22}px, ${top - 22}px)`;
            showTarget(squareAt(event.clientX, top));
        } else if (press.isMoving && !press.tile && zoom.scale > 1) {
            zoom.x = press.from.x + x;
            zoom.y = press.from.y + y;
            drawZoom();
        }
    }

    function endPress(event) {
        if (event.pointerId !== press?.id) {
            return;
        }
        const {
            tile, square, isMoving, ghost, lift,
        } = press;
        press = null;
        ghost?.remove();
        showTarget(-1);
        sheetEl.classList.remove('panning');
        if (event.type === 'pointercancel') {
            return;
        }
        if (!isMoving) {
            change(() => (square === null ? tapTile(tile) : tapSquare(square)));
        } else if (ghost && tiles.includes(tile)) {
            change(() => dropTile(tile, event.clientX, event.clientY - lift, event.clientY));
        }
    }

    // On the board, or back in the rack in a new place.
    function dropTile(tile, x, y, fingerY) {
        const square = squareAt(x, y);
        const rack = rackEl.getBoundingClientRect();
        if (square >= 0) {
            layTile(tile, square);
        } else if (fingerY > rack.top - 20) {
            const place = Math.floor(((x - rack.left) / rack.width) * RACK_SIZE);
            recall(tile);
            tiles = tiles.filter((other) => other !== tile);
            tiles.splice(clamp(place, 0, tiles.length), 0, tile);
        }
    }

    for (const el of [rackEl, sheetEl]) {
        el.addEventListener('pointermove', movePress);
        el.addEventListener('pointerup', endPress);
        el.addEventListener('pointercancel', endPress);
        // Presses are handled above. This is for the keyboard and screen readers.
        el.addEventListener('click', (event) => {
            const button = event.target.closest('button');
            if (event.detail === 0 && button) {
                change(() => (el === rackEl ? tapTile(tiles[button.dataset.index])
                    : tapSquare(Number(button.dataset.square))));
            }
        });
    }

    // ----- Typing -----

    const ARROWS = {
        arrowleft: [0, -1], arrowright: [0, 1], arrowup: [-1, 0], arrowdown: [1, 0],
    };

    // To the next open square that way, or from nothing to the center.
    function stepCaret([down, across]) {
        let row = rowOf(caret?.square ?? CENTER);
        let col = colOf(caret?.square ?? CENTER);
        if (caret || !isOpen(CENTER)) {
            do {
                row += down;
                col += across;
                if (row < 0 || col < 0 || row >= SIZE || col >= SIZE) {
                    return;
                }
            } while (!isOpen(row * SIZE + col));
        }
        caret = { square: row * SIZE + col, isDown: caret?.isDown ?? false };
        zoomTo(caret.square);
        if (document.activeElement.closest('.square')) {
            squareEls[caret.square].focus();
        }
    }

    function typeLetter(letter) {
        const findTile = (kind) => tiles.find((tile) => !isLaid(tile) && tile.letter === kind);
        const tile = findTile(letter);
        const blank = findTile(BLANK);
        if (caret && (tile || blank)) {
            layTile(tile ?? blank, caret.square, tile ? null : letter);
        }
    }

    const canType = (event) => info && !info.isWaiting && !info.result
        && !event.ctrlKey && !event.metaKey && !event.altKey && !GameHub.isPopupOpen()
        && document.querySelector('.pass-cover').hidden && !event.target.closest('input, select');

    document.addEventListener('keydown', (event) => {
        if (!canType(event)) {
            return;
        }
        const key = event.key.toLowerCase();
        const isLetter = /^[a-z]$/.test(key);
        const button = event.target.closest('button, a');
        if (choosing) {
            if (isLetter || key === 'escape') {
                chooseLetter(isLetter ? key : null);
            }
        } else if (swapping) {
            if (key === 'escape') {
                swapEl.click();
            }
        } else if (isLetter) {
            change(() => typeLetter(key));
        } else if (ARROWS[key]) {
            event.preventDefault();
            change(() => stepCaret(ARROWS[key]));
        } else if (key === ' ' && caret && !button) {
            event.preventDefault();
            change(() => tapSquare(caret.square));
        } else if (key === 'backspace') {
            change(recallLast);
        } else if (key === 'escape') {
            change(recallAll);
        } else if (key === 'enter' && tiles.some(isLaid)
            && (!button || button.classList.contains('square'))) {
            event.preventDefault();
            playTiles();
        }
    });

    // ----- Starting -----

    const isText = (value, pattern) => typeof value === 'string' && pattern.test(value);

    function hear(before, { view }) {
        const { last } = view;
        if (view.turn === before.view.turn && !view.ended) {
            return;
        }
        if (last?.words) {
            Sound.place(last.squares.length);
            if (last.squares.length === Rules.RACK_SIZE) {
                Sound.good();
            }
        } else if (last?.swapped) {
            Sound.card(last.swapped);
        } else {
            Sound.pass();
        }
    }

    const party = Party.createGame({
        name: 'crossword-tiles',
        hear,
        rules: Rules,
        hasSecrets: true,
        draw,
        chooseMove,
        describe,
        note,
        score: ({ view }, seat) => view.scores[seat],
        isLong: ({ view }) => view.board[CENTER] !== EMPTY,
        isValidState(state, count) {
            return state.count === count && state.out.length === 0
                && isText(state.board, /^[a-zA-Z.]{225}$/) && isText(state.bag, /^[a-z?]*$/)
                && state.racks.length === count
                && state.racks.every((rack) => isText(rack, /^[a-z?]{0,7}$/))
                && state.scores.length === count && state.scores.every(Number.isInteger)
                && Number.isInteger(state.turn) && state.turn >= 0 && state.turn < count
                && Number.isInteger(state.passes) && [null, 'out', 'stuck'].includes(state.ended)
                && (state.last === null || state.last.seat < count);
        },
    });
})();
