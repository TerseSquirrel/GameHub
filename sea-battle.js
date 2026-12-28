(() => {
    'use strict';

    const Rules = globalThis.SeaBattleRules;
    const { SIZE, SHIPS } = Rules;
    const CELLS = SIZE * SIZE;

    const byId = (id) => document.getElementById(id);
    const boardEl = byId('board');
    const seaEl = byId('sea');
    const squaresEl = byId('squares');
    const miniEl = byId('mini');
    const miniSeaEl = byId('mini-sea');
    const tallyEl = byId('tally');
    const reportEl = byId('report');
    const hintEl = byId('hint');
    const shuffleEl = byId('shuffle');
    const readyEl = byId('ready');
    const fireEl = byId('fire');

    const rowOf = (square) => Math.floor(square / SIZE);
    const colOf = (square) => square % SIZE;
    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // Every place each ship could go: { ship, squares }.
    const PLACES = SHIPS.map((_, index) => Array.from({ length: CELLS }, (__, square) => square)
        .flatMap((square) => [[square, false], [square, true]])
        .map((ship) => ({ ship, squares: Rules.squaresOf(index, ship) }))
        .filter(({ squares }) => squares));

    function randomFleet() {
        const used = new Set();
        return PLACES.map((places) => {
            const { ship, squares } = pickOne(places.filter(
                (place) => !place.squares.some((square) => used.has(square))));
            squares.forEach((square) => used.add(square));
            return ship;
        });
    }

    // ----- Computer player -----

    // How often the easy computer fires anywhere, even after a hit.
    const EASY_MISTAKES = 0.3;
    // How much more likely a place is for each hit it would explain.
    const HIT_WEIGHT = 40;

    const isBeside = (a, b) => Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b)) === 1;

    // It works only from its own view, which has no fleet but its own.
    function chooseMove(view, seat, level) {
        if (Rules.isPlacing(view)) {
            return randomFleet();
        }
        const shots = new Map(view.shots[seat].map(({ square, isHit }) => [square, isHit]));
        const sunk = view.sunk[1 - seat];
        const sunkSquares = sunk.flatMap(({ index, ship }) => Rules.squaresOf(index, ship));
        // Hits on ships that are still afloat.
        const hits = [...shots.keys()]
            .filter((square) => shots.get(square) && !sunkSquares.includes(square));
        const open = Array.from({ length: CELLS }, (_, square) => square)
            .filter((square) => !shots.has(square));
        if (level === 'easy') {
            const near = open.filter((square) => hits.some((hit) => isBeside(hit, square)));
            return pickOne(near.length && Math.random() >= EASY_MISTAKES ? near : open);
        }
        // Counts the ways the ships left could cover each square.
        const scores = Array(CELLS).fill(0);
        PLACES.forEach((places, index) => {
            if (sunk.some((lost) => lost.index === index)) {
                return;
            }
            for (const { squares } of places) {
                if (squares.every((square) => !shots.has(square) || hits.includes(square))) {
                    const weight = HIT_WEIGHT ** squares.filter((square) => hits.includes(square)).length;
                    squares.forEach((square) => {
                        scores[square] += weight;
                    });
                }
            }
        });
        const best = Math.max(...open.map((square) => scores[square]));
        return pickOne(open.filter((square) => scores[square] === best));
    }

    // ----- Page state -----

    let info = null;
    // This player's fleet while placing it. It is only sent once it is ready.
    let draft = null;
    // A ship being pressed at x, y: { index, square, ship, isBlocked, hasMoved, x, y }.
    let drag = null;
    let aim = null;
    let ignoreClick = false;

    // 'place', then 'wait' for the other player, then 'battle' and 'over'.
    function stageOf({ view, result, viewer }) {
        if (result) {
            return 'over';
        }
        return !Rules.isPlacing(view) ? 'battle' : view.ready[viewer] ? 'wait' : 'place';
    }

    const isTried = (square) => info.view.shots[info.viewer].some((shot) => shot.square === square);

    const squareEls = Array.from({ length: CELLS }, () => {
        const square = document.createElement('button');
        square.type = 'button';
        square.className = 'square';
        squaresEl.append(square);
        return square;
    });

    // ----- Placing ships -----

    const withShip = (index, ship) => draft.map((old, i) => (i === index ? ship : old));

    // Keeps a ship inside the sea.
    function clampShip(index, row, col, isDown) {
        const last = SIZE - SHIPS[index].size;
        const clamp = (value, max) => Math.min(Math.max(value, 0), max);
        const square = clamp(row, isDown ? last : SIZE - 1) * SIZE
            + clamp(col, isDown ? SIZE - 1 : last);
        return [square, isDown];
    }

    // Turns a ship about a square, or in the nearest place with room.
    function turnShip(index, square) {
        const [start, isDown] = draft[index];
        const offset = rowOf(square) - rowOf(start) + colOf(square) - colOf(start);
        const [goal] = clampShip(index, rowOf(square) - (isDown ? 0 : offset),
            colOf(square) - (isDown ? offset : 0), !isDown);
        const distance = ([place]) => Math.abs(rowOf(place) - rowOf(goal))
            + Math.abs(colOf(place) - colOf(goal));
        const options = PLACES[index].map(({ ship }) => ship)
            .filter((ship) => ship[1] !== isDown && Rules.isFleet(withShip(index, ship)))
            .sort((a, b) => distance(a) - distance(b));
        if (options.length) {
            draft = withShip(index, options[0]);
        }
    }

    // Moves a ship with the keyboard, past any others in the way.
    function pushShip(square, [rowStep, colStep]) {
        const index = Rules.shipAt(draft, square);
        const [start, isDown] = draft[index];
        for (let i = 1; i < SIZE; i++) {
            const row = rowOf(start) + rowStep * i;
            const col = colOf(start) + colStep * i;
            const ship = clampShip(index, row, col, isDown);
            if (ship[0] !== row * SIZE + col) {
                return;
            }
            if (Rules.isFleet(withShip(index, ship))) {
                draft = withShip(index, ship);
                versus.redraw();
                squareEls[square + ship[0] - start].focus();
                return;
            }
        }
    }

    function startDrag(event) {
        const square = squareEls.indexOf(event.target);
        if (!event.isPrimary || event.button !== 0) {
            return;
        }
        ignoreClick = false;
        const index = stageOf(info) === 'place' && square >= 0 ? Rules.shipAt(draft, square) : -1;
        if (index >= 0) {
            drag = {
                index, square, ship: draft[index], isBlocked: false, hasMoved: false,
                x: event.clientX, y: event.clientY,
            };
        }
    }

    function moveDrag(event) {
        if (!drag || !event.isPrimary) {
            return;
        }
        const size = squaresEl.getBoundingClientRect().width / SIZE;
        const cols = Math.round((event.clientX - drag.x) / size);
        const rows = Math.round((event.clientY - drag.y) / size);
        if (!drag.hasMoved && !cols && !rows) {
            return;
        }
        const [start, isDown] = draft[drag.index];
        const ship = clampShip(drag.index, rowOf(start) + rows, colOf(start) + cols, isDown);
        const isBlocked = !Rules.isFleet(withShip(drag.index, ship));
        drag = { ...drag, ship, isBlocked, hasMoved: true };
        versus.redraw();
    }

    function endDrag(event) {
        if (!drag || !event.isPrimary) {
            return;
        }
        // Taps on ships are handled here, so a click that follows is ignored.
        ignoreClick = true;
        if (event.type === 'pointerup' && !drag.hasMoved) {
            turnShip(drag.index, drag.square);
        } else if (event.type === 'pointerup' && !drag.isBlocked) {
            draft = withShip(drag.index, drag.ship);
        }
        drag = null;
        versus.redraw();
    }

    // ----- Input -----

    function tap(square) {
        const stage = stageOf(info);
        if (stage === 'place') {
            const index = Rules.shipAt(draft, square);
            if (index >= 0) {
                turnShip(index, square);
            }
        } else if (stage === 'battle' && !isTried(square)) {
            if (aim === square) {
                fire();
                return;
            }
            aim = square;
        }
        versus.redraw();
    }

    function fire() {
        if (aim !== null) {
            versus.play(aim);
        }
    }

    squaresEl.addEventListener('pointerdown', startDrag);
    // Otherwise a quick drag counts as a swipe, and the next tap only stops it.
    squaresEl.addEventListener('touchstart', (event) => {
        if (drag) {
            event.preventDefault();
        }
    }, { passive: false });
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    squaresEl.addEventListener('click', (event) => {
        const square = squareEls.indexOf(event.target);
        // Clicks from the keyboard have no detail, and never follow a press.
        if (square >= 0 && !(ignoreClick && event.detail)) {
            tap(square);
        }
        ignoreClick = false;
    });

    squaresEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const square = squareEls.indexOf(document.activeElement);
        if (!step || square < 0) {
            return;
        }
        event.preventDefault();
        if (event.shiftKey && stageOf(info) === 'place' && Rules.shipAt(draft, square) >= 0) {
            pushShip(square, step);
            return;
        }
        const row = rowOf(square) + step[0];
        const col = colOf(square) + step[1];
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
            squareEls[row * SIZE + col].focus();
        }
    });

    shuffleEl.addEventListener('click', () => {
        draft = randomFleet();
        versus.redraw();
    });
    readyEl.addEventListener('click', () => versus.play(draft));
    fireEl.addEventListener('click', fire);

    // ----- Pictures -----

    // Everything is drawn ten units to a square.
    const GRID = Array.from({ length: SIZE - 1 },
        (_, i) => `M${i * 10 + 10} 0V100M0 ${i * 10 + 10}H100`).join('');

    const moveTo = (square) => `translate(${colOf(square) * 10} ${rowOf(square) * 10})`;

    // A ship pointing right.
    function drawHull(size) {
        const end = size * 10;
        const decks = Array.from({ length: size },
            (_, i) => `<circle class="deck" cx="${i * 10 + 5}" cy="5" r="1.6"/>`);
        return `<path class="hull" d="M1.2 5Q1.2 1.7 5 1.7H${end - 7}Q${end - 2} 2.5 ${end - 0.8} 5Q${
            end - 2} 7.5 ${end - 7} 8.3H5Q1.2 8.3 1.2 5Z"/>${decks.join('')}`;
    }

    function drawShip(index, [square, isDown], className = '') {
        const turn = isDown ? ' translate(10 0) rotate(90)' : '';
        return `<g class="${className}" transform="${moveTo(square)}${turn}">${
            drawHull(SHIPS[index].size)}</g>`;
    }

    function drawShot({ square, isHit }, isLatest) {
        const mark = isHit
            ? '<circle class="hit" cx="5" cy="5" r="3.4"/><path class="cross" d="M3.5 3.5 6.5 6.5M6.5 3.5 3.5 6.5"/>'
            : '<circle class="miss" cx="5" cy="5" r="1.7"/>';
        const ring = isLatest
            ? '<rect class="latest" x="0.6" y="0.6" width="8.8" height="8.8" rx="1"/>' : '';
        return `<g transform="${moveTo(square)}">${mark}${ring}</g>`;
    }

    const drawAim = (square) => `<g transform="${moveTo(square)}">
        <rect class="aim-back" width="10" height="10"/>
        <path class="aim" d="M5 1V9M1 5H9"/><circle class="aim" cx="5" cy="5" r="2.6"/></g>`;

    const drawSea = (content) => `<svg viewBox="0 0 100 100" aria-hidden="true">
        <rect class="water" width="100" height="100"/><path class="grid" d="${GRID}"/>${content}</svg>`;

    // One player's sea, with whatever this player knows about it.
    function drawWaters(owner) {
        const { view } = info;
        const ships = (view.fleets[owner] || []).map((ship, index) => drawShip(index, ship));
        view.sunk[owner].forEach(({ index, ship }) => {
            ships[index] = drawShip(index, ship, 'sunk');
        });
        const shots = view.shots[1 - owner]
            .map((shot, i, { length }) => drawShot(shot, i === length - 1));
        return [...ships, ...shots].join('');
    }

    function drawDraft() {
        const ships = draft.map((ship, index) => (drag?.index === index ? '' : drawShip(index, ship)));
        if (drag) {
            ships.push(drawShip(drag.index, drag.ship, drag.isBlocked ? 'blocked' : 'moving'));
        }
        return ships.join('');
    }

    // The other player's ships, with the sunk ones crossed out.
    function drawTally(enemy) {
        const sunk = info.view.sunk[enemy].map(({ index }) => index);
        let x = 0;
        const ships = SHIPS.map(({ size }, index) => {
            const isSunk = sunk.includes(index);
            const strike = isSunk ? `<path class="strike" d="M1 9 ${size * 10 - 1} 1"/>` : '';
            const ship = `<g class="${isSunk ? 'sunk' : ''}" transform="translate(${x} 0)">${
                drawHull(size)}${strike}</g>`;
            x += size * 10 + 5;
            return ship;
        });
        tallyEl.innerHTML = `<svg viewBox="0 0 ${x - 5} 10" aria-hidden="true">${ships.join('')}</svg>`;
        const left = SHIPS.filter((_, index) => !sunk.includes(index)).map(({ name }) => name);
        tallyEl.setAttribute('aria-label', `Enemy ships left: ${left.join(', ') || 'none'}`);
    }

    // ----- Words -----

    const sunkAt = (owner, square) => info.view.sunk[owner].find(
        ({ index, ship }) => Rules.squaresOf(index, ship).includes(square));

    // What the latest shot by a seat did.
    function describeShot(shooter) {
        const { view, names, viewer } = info;
        const shot = view.shots[shooter].at(-1);
        if (!shot) {
            return '';
        }
        const owner = 1 - shooter;
        const name = names[shooter];
        const lost = sunkAt(owner, shot.square);
        if (lost) {
            return `${name} sank ${owner === viewer ? 'your' : 'the'} ${SHIPS[lost.index].name}!`;
        }
        if (!shot.isHit) {
            return `${name} missed.`;
        }
        return owner === viewer
            ? `${name} hit your ${SHIPS[Rules.shipAt(view.fleets[owner], shot.square)].name}!`
            : `${name} hit a ship!`;
    }

    function describeSquare(square, stage) {
        const { view, viewer } = info;
        const enemy = 1 - viewer;
        const isOwn = stage === 'place' || stage === 'wait';
        const fleet = stage === 'place' ? draft : view.fleets[isOwn ? viewer : enemy];
        const ship = fleet ? SHIPS[Rules.shipAt(fleet, square)]?.name : '';
        if (isOwn) {
            return ship || 'empty';
        }
        const lost = sunkAt(enemy, square);
        if (lost) {
            return `${SHIPS[lost.index].name}, sunk`;
        }
        const shot = view.shots[viewer].find((other) => other.square === square);
        const state = shot ? (shot.isHit ? 'hit' : 'miss') : square === aim ? 'aimed here' : 'not tried';
        return ship ? `${ship}, ${state}` : state;
    }

    const HINTS = {
        place: 'Drag ships to move them. Tap one to turn it.',
        wait: 'Your ships are ready.',
        battle: 'Tap a square to aim, then tap Fire.',
        over: 'Red ships were sunk.',
    };

    // ----- Drawing -----

    function draw(next) {
        info = next;
        const { view, viewer, canPlay } = info;
        const enemy = 1 - viewer;
        const stage = stageOf(info);
        if (stage === 'place') {
            draft ??= randomFleet();
        } else {
            draft = null;
            drag = null;
        }
        if (stage !== 'battle' || (aim !== null && isTried(aim))) {
            aim = null;
        }

        const isPlacing = stage === 'place' || stage === 'wait';
        seaEl.innerHTML = drawSea(stage === 'place' ? drawDraft()
            : stage === 'wait' ? drawWaters(viewer)
                : (aim === null ? '' : drawAim(aim)) + drawWaters(enemy));
        squaresEl.setAttribute('aria-label', isPlacing ? 'Your sea' : 'Enemy sea');
        boardEl.classList.toggle('placing', stage === 'place');
        squareEls.forEach((el, square) => {
            el.classList.toggle('open', stage === 'battle' && !isTried(square));
            el.classList.toggle('ship', stage === 'place' && Rules.shipAt(draft, square) >= 0);
            el.setAttribute('aria-label', `${String.fromCharCode(65 + rowOf(square))}${
                colOf(square) + 1}, ${describeSquare(square, stage)}`);
        });

        miniEl.hidden = isPlacing;
        tallyEl.hidden = isPlacing;
        miniSeaEl.innerHTML = isPlacing ? '' : drawSea(drawWaters(viewer));
        miniSeaEl.setAttribute('aria-label',
            `Your fleet, ${SHIPS.length - view.sunk[viewer].length} ships left`);
        drawTally(enemy);

        shuffleEl.hidden = !isPlacing;
        shuffleEl.disabled = stage !== 'place';
        readyEl.hidden = !isPlacing;
        readyEl.disabled = stage !== 'place' || !canPlay;
        fireEl.hidden = stage !== 'battle';
        fireEl.disabled = !canPlay || aim === null;

        // The most recent shot comes last.
        reportEl.textContent = stage === 'battle'
            ? [view.turn, 1 - view.turn].map(describeShot).join(' ').trim() : '';
        hintEl.textContent = HINTS[stage];
    }

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;

    function isValidState({ starter, turn, ready, fleets, shots }) {
        const areFleetsValid = fleets.length === 2 && ready.length === 2
            && fleets.every((fleet, seat) => ready[seat] === (fleet !== null)
                && (fleet === null || Rules.isFleet(fleet)));
        const areShotsValid = shots.length === 2 && shots.every((squares) => (
            squares.every(Rules.isSquare) && new Set(squares).size === squares.length
            && (fleets.every(Boolean) || !squares.length)));
        return isSeat(starter) && isSeat(turn) && areFleetsValid && areShotsValid;
    }

    function hear(before, { view, viewer }) {
        const shooter = view.shots.findIndex((shots, seat) => (
            shots.length > before.view.shots[seat].length));
        if (shooter < 0) {
            Sound.place();
            return;
        }
        if (!view.shots[shooter].at(-1).isHit) {
            Sound.splash();
            return;
        }
        Sound.boom();
        if (view.sunk[1 - shooter].length > before.view.sunk[1 - shooter].length) {
            (shooter === viewer ? Sound.good : Sound.lost)();
        }
    }

    const versus = Versus.createGame({
        name: 'sea-battle',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName: (view) => (Rules.isPlacing(view) ? 'placing ships' : ''),
        isLong: ({ view, viewer }) => view.ready[viewer],
    });
})();
