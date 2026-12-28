(() => {
    'use strict';

    const Rules = globalThis.PathTilesRules;
    const { SIZE, TILES, FACING } = Rules;
    const TURNS = 4;

    const byId = (id) => document.getElementById(id);
    const fieldEl = byId('field');
    const handEl = byId('hand');
    const turnEl = byId('turn-tile');
    const placeEl = byId('place-tile');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const rowOf = (square) => Math.floor(square / SIZE);
    const colOf = (square) => square % SIZE;

    // ----- Computer player -----

    // How many ways the hidden tiles are dealt out to try each move.
    const WORLDS = 36;
    // Lets the page do something else after working for this long.
    const REST_MS = 12;

    function shuffle(list) {
        return list.map((value) => ({ value, order: Math.random() }))
            .sort((a, b) => a.order - b.order).map(({ value }) => value);
    }

    const movesFor = (hand) => hand.flatMap(
        (tile) => TILES[tile].map((_, turn) => ({ tile, turn })));

    async function chooseMove(view, seat, level) {
        const hand = view.hands[seat];
        const moves = movesFor(hand).filter(
            ({ tile, turn }) => Rules.isAllowed(view, seat, hand, tile, turn));
        if (level === 'easy') {
            return pickOne(moves);
        }
        const used = new Set([...hand, ...view.board.filter(Boolean).map(([tile]) => tile)]);
        const hidden = TILES.map((_, tile) => tile).filter((tile) => !used.has(tile));
        const scores = moves.map(() => 0);
        let rested = performance.now();
        for (let world = 0; world < WORLDS; world++) {
            const tiles = shuffle(hidden);
            moves.forEach((move, i) => {
                scores[i] += tryMove(view, seat, move, tiles);
            });
            if (performance.now() - rested > REST_MS) {
                await new Promise((resolve) => {
                    setTimeout(resolve);
                });
                rested = performance.now();
            }
        }
        return moves[scores.indexOf(Math.max(...scores))];
    }

    // Plays the rest of the game with tiles that come up at random, and nobody
    // goes out while they have another choice. Returns this player's share of the
    // win.
    function tryMove(view, seat, first, tiles) {
        let state = { ...view, ...Rules.follow(view, seat, first.tile, first.turn), moves: view.moves + 1 };
        let player = seat;
        const rest = [...tiles];
        const isIn = (i) => state.lost[i] === null;
        for (;;) {
            const left = state.lost.map((_, i) => i).filter(isIn);
            if (left.length < 2 || !rest.length) {
                const winners = left.length ? left : state.lost.map((_, i) => i)
                    .filter((i) => state.lost[i].move === state.moves);
                return winners.includes(seat) ? 1 / winners.length : 0;
            }
            do {
                player = (player + 1) % view.count;
            } while (!isIn(player));
            // About as much choice as three tiles would give.
            const options = shuffle(movesFor(rest.slice(0, 2)));
            let next = null;
            for (const { tile, turn } of options) {
                const after = { tile, ...Rules.follow(state, player, tile, turn) };
                next = next && after.lost[player] ? next : after;
                if (!after.lost[player]) {
                    break;
                }
            }
            const { tile, ...changes } = next;
            rest.splice(rest.indexOf(tile), 1);
            state = { ...state, ...changes, moves: state.moves + 1 };
        }
    }

    // ----- Shapes -----

    // A tile is thirty units wide, with its points a third of the way in.
    const TILE = 30;
    const SPOTS = [[10, 0], [20, 0], [30, 10], [30, 20], [20, 30], [10, 30], [0, 20], [0, 10]];
    const INWARD = [[0, 1], [-1, 0], [0, -1], [1, 0]];
    const BEND = 12;

    // The four points of the curve between two of a tile's points.
    function curveOf(from, to) {
        const inside = (point) => {
            const [x, y] = INWARD[Math.floor(point / 2)];
            return [SPOTS[point][0] + x * BEND, SPOTS[point][1] + y * BEND];
        };
        return [SPOTS[from], inside(from), inside(to), SPOTS[to]];
    }

    const mix = (a, b, share) => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];

    // The first part of a curve.
    function trimCurve([a, b, c, d], share) {
        const [ab, bc, cd] = [mix(a, b, share), mix(b, c, share), mix(c, d, share)];
        const [abc, bcd] = [mix(ab, bc, share), mix(bc, cd, share)];
        return [a, ab, abc, mix(abc, bcd, share)];
    }

    const shift = (curve, square) => curve.map(
        ([x, y]) => [x + colOf(square) * TILE, y + rowOf(square) * TILE]);

    const write = ([a, b, c, d]) => `M${a.map(round)}C${b.map(round)} ${c.map(round)} ${d.map(round)}`;
    const round = (value) => Math.round(value * 100) / 100;

    // The curves a marker goes along from its start, for a distance in tiles.
    function trailOf(board, { square, point }, distance) {
        const curves = [];
        for (let gone = 0; gone < distance; gone++) {
            const [tile, turn] = board[square];
            const exit = TILES[tile][turn][point];
            const curve = shift(curveOf(point, exit), square);
            curves.push(distance - gone < 1 ? trimCurve(curve, distance - gone) : curve);
            square = Rules.neighbor(square, exit);
            point = FACING[exit];
        }
        return curves;
    }

    function endOf(curves, { square, point }) {
        return curves.length ? curves[curves.length - 1][3]
            : [SPOTS[point][0] + colOf(square) * TILE, SPOTS[point][1] + rowOf(square) * TILE];
    }

    // ----- Pictures -----

    // Each player's marker has a shape as well as a color.
    const SHAPES = [
        '<circle r="4.6"/>',
        '<path d="M0-5.6 5.2 3.8H-5.2Z"/>',
        '<rect x="-4.1" y="-4.1" width="8.2" height="8.2"/>',
        '<path d="M0-5.8 5.8 0 0 5.8-5.8 0Z"/>',
        '<path d="M-1.9-5.4h3.8v3.5h3.5v3.8h-3.5v3.5h-3.8v-3.5h-3.5v-3.8h3.5Z"/>',
        '<path d="M-3-5.2H3L6 0 3 5.2H-3L-6 0Z"/>',
    ];

    const drawMarker = (seat, [x, y], className = '') => `<g class="seat${seat} marker ${className}"
        transform="translate(${round(x)} ${round(y)})">${SHAPES[seat]}</g>`;

    const drawIcon = (seat) => `<svg class="icon" viewBox="-7 -7 14 14" aria-hidden="true">${
        drawMarker(seat, [0, 0])}</svg>`;

    // A tile's four paths, each with an edge so that they cross clearly.
    function drawTile(tile, turn) {
        const links = TILES[tile][turn];
        const paths = links.flatMap((to, from) => (to > from ? [write(curveOf(from, to))] : []));
        return `<rect class="face" x="0.4" y="0.4" width="29.2" height="29.2" rx="2"/>${
            paths.map((path) => `<path class="gap" d="${path}"/><path class="path" d="${path}"/>`).join('')}`;
    }

    const placeTile = ([tile, turn], square, className = '') => `<g class="placed ${className}"
        transform="translate(${colOf(square) * TILE} ${rowOf(square) * TILE})">${drawTile(tile, turn)}</g>`;

    // ----- Page state -----

    let info = null;
    let picked = null;
    // Which way round each tile in the hand was left.
    const turns = new Map();
    // How far each marker is shown to have gone, which catches up with the rules.
    let shown = [];
    let frame = 0;
    let boardKey = '';
    let handKey = '';
    let lastGame = '';
    let drawnMoves = 0;

    const myHand = () => info.view.hands[info.viewer] || [];
    const canPlan = () => !info.isWaiting && !info.result && info.view.lost[info.viewer] === null;
    const turnOf = (tile) => turns.get(tile) || 0;

    function isAllowed() {
        return picked !== null
            && Rules.isAllowed(info.view, info.viewer, myHand(), picked, turnOf(picked));
    }

    // ----- Drawing -----

    const GRID = Array.from({ length: SIZE - 1 }, (_, i) => {
        const place = (i + 1) * TILE;
        const end = SIZE * TILE;
        return `M0 ${place}H${end}M${place} 0V${end}`;
    }).join('');

    function drawBoard() {
        const { view } = info;
        const { board, latest } = view;
        const plan = picked === null || !canPlan() ? null
            : Rules.follow(view, info.viewer, picked, turnOf(picked));
        const key = JSON.stringify([board, view.lost, view.markers, picked, plan && turnOf(picked), info.viewer,
            info.mode, info.count, Boolean(info.result)]);
        if (key === boardKey) {
            return;
        }
        boardKey = key;
        const mine = view.markers[info.viewer];
        const tiles = board.map((placed, square) => (placed ? placeTile(placed, square,
            latest?.square === square ? 'latest' : '') : ''));
        const goal = canPlan() && mine && !plan
            ? `<rect class="goal" x="${colOf(mine.square) * TILE + 1}" y="${
                rowOf(mine.square) * TILE + 1}" width="${TILE - 2}" height="${TILE - 2}" rx="2"/>` : '';
        const ghost = plan ? placeTile([picked, turnOf(picked)], mine.square, 'ghost') : '';
        fieldEl.innerHTML = `<svg viewBox="-6 -6 ${SIZE * TILE + 12} ${SIZE * TILE + 12}" aria-hidden="true">
            <rect class="table" width="${SIZE * TILE}" height="${SIZE * TILE}"/>
            <path class="grid" d="${GRID}"/>${tiles.join('')}${goal}${ghost}
            <g id="plan">${plan ? drawPlan(plan) : ''}</g><g id="trails"></g></svg>`;
        describeBoard(plan);
    }

    // Where a tile would take everyone it touches.
    function drawPlan(plan) {
        const { view } = info;
        return view.markers.map((marker, seat) => {
            if (!marker || plan.travel[seat] === view.travel[seat]) {
                return '';
            }
            const curves = trailOf(plan.board, view.starts[seat], plan.travel[seat]);
            const fresh = curves.slice(Math.floor(view.travel[seat]));
            const [x, y] = endOf(curves, view.starts[seat]);
            const end = plan.lost[seat]
                ? `<path class="cross" d="M${round(x - 4)} ${round(y - 4)}l8 8m0-8l-8 8"/>`
                : drawMarker(seat, [x, y], 'faint');
            return `<path class="plan seat${seat}" d="${fresh.map(write).join('')}"/>${end}`;
        }).join('');
    }

    function drawTrails() {
        const { view: { starts, lost, board }, viewer } = info;
        const trailsEl = byId('trails');
        const order = starts.map((_, seat) => seat)
            // This player's marker goes on top, and those who are out go under.
            .sort((a, b) => (a === viewer) - (b === viewer) || Boolean(lost[b]) - Boolean(lost[a]));
        trailsEl.innerHTML = order.map((seat) => {
            const curves = trailOf(board, starts[seat], shown[seat]);
            const isOut = lost[seat] && shown[seat] >= info.view.travel[seat];
            return `<path class="trail seat${seat}${lost[seat] ? ' out' : ''}" d="${
                curves.map(write).join('')}"/>${
                drawMarker(seat, endOf(curves, starts[seat]), isOut ? 'out' : seat === viewer ? 'mine' : '')}`;
        }).join('');
    }

    // Milliseconds for each tile crossed, and at most for a whole path.
    const STEP_MS = 330;
    const LONGEST_MS = 1300;

    function moveMarkers(isSameGame) {
        const goal = info.view.travel;
        cancelAnimationFrame(frame);
        const from = shown;
        const farthest = Math.max(...goal.map((distance, seat) => distance - (from[seat] ?? 0)));
        if (!isSameGame || farthest <= 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
            shown = [...goal];
            drawTrails();
            return;
        }
        const duration = Math.min(LONGEST_MS, farthest * STEP_MS);
        const started = performance.now();
        const step = (now) => {
            const share = Math.min(1, Math.max(0, (now - started) / duration));
            shown = goal.map((distance, seat) => from[seat] + (distance - from[seat]) * share);
            drawTrails();
            if (share < 1) {
                frame = requestAnimationFrame(step);
            }
        };
        drawTrails();
        frame = requestAnimationFrame(step);
    }

    function drawHand() {
        const hand = canPlan() ? myHand() : [];
        const canPlace = info.canPlay && isAllowed();
        turnEl.disabled = picked === null;
        placeEl.disabled = !canPlace;
        const key = JSON.stringify([hand, hand.map(turnOf), picked]);
        if (key === handKey) {
            return;
        }
        handKey = key;
        const focused = document.activeElement?.dataset?.tile;
        handEl.replaceChildren(...hand.map((tile, i) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'hand-tile';
            button.dataset.tile = tile;
            button.classList.toggle('picked', tile === picked);
            button.setAttribute('aria-pressed', tile === picked);
            button.setAttribute('aria-label', `Tile ${i + 1}: ${describeTile(tile)}`);
            button.innerHTML = `<svg viewBox="0 0 30 30" aria-hidden="true">${drawTile(tile, turnOf(tile))}</svg>`;
            button.addEventListener('click', () => tapTile(tile));
            return button;
        }));
        if (focused) {
            handEl.querySelector(`[data-tile="${focused}"]`)?.focus();
        }
    }

    function draw(next) {
        info = next;
        const { view } = info;
        if (!canPlan() || !myHand().includes(picked)) {
            picked = null;
        }
        const wasMoves = drawnMoves;
        drawnMoves = view.moves;
        // Only a move or two on from what is shown is worth animating.
        const game = JSON.stringify([view.starts, info.mode]);
        const isSameGame = game === lastGame && view.moves >= wasMoves;
        lastGame = game;
        if (!isSameGame) {
            turns.clear();
        }
        const key = boardKey;
        drawBoard();
        drawHand();
        if (key !== boardKey) {
            const isMoved = !isSameGame || view.moves !== wasMoves || shown.length !== view.count;
            if (isMoved) {
                moveMarkers(isSameGame);
            } else {
                drawTrails();
            }
        }
    }

    // ----- Words -----

    const SIDES = ['top', 'right', 'bottom', 'left'];

    const describeTile = (tile) => TILES[tile][turnOf(tile)].flatMap((to, from) => (
        to > from ? [`${SIDES[Math.floor(from / 2)]} to ${SIDES[Math.floor(to / 2)]}`] : [])).join(', ');

    const describeSquare = (square) => `row ${rowOf(square) + 1}, column ${colOf(square) + 1}`;

    function describeBoard(plan) {
        const { view, names, viewer } = info;
        const where = view.markers.flatMap((marker, seat) => (
            marker ? [`${names[seat]} at ${describeSquare(marker.square)}`] : []));
        const mine = plan && (plan.lost[viewer] ? 'This tile would put you out'
            : `This tile would take you to ${describeSquare(plan.markers[viewer].square)}`);
        fieldEl.setAttribute('aria-label', ['Board', ...where, mine].filter(Boolean).join('. '));
    }

    // Who went out with the latest tile.
    function describeLosses({ view: { lost, moves }, names }) {
        const gone = lost.map((_, seat) => seat).filter(
            (seat) => lost[seat] && lost[seat].how !== 'left' && lost[seat].move === moves);
        if (!moves || !gone.length) {
            return '';
        }
        const how = gone.every((seat) => lost[seat].how === 'crash') ? 'crashed'
            : gone.every((seat) => lost[seat].how === 'edge') ? 'left the board' : 'went out';
        return `${Party.joinNames(gone.map((seat) => names[seat]))} ${how}!`;
    }

    // While a shared device changes hands, this is newer than what was drawn.
    function describe(latest) {
        const {
            view, result, names, viewer, mode,
        } = latest;
        if (result) {
            return undefined;
        }
        if (picked !== null && !isAllowed()) {
            return 'That puts you out, but another way won\'t.';
        }
        const name = names[view.turn];
        return [describeLosses(latest), view.lost[viewer] && mode !== 'local' ? 'You are out.' : '', name === 'You' ? 'Your turn.' : `${name}'s turn.`].filter(Boolean).join(' ');
    }

    // ----- Input -----

    // Tapping a tile picks it, and tapping it again turns it.
    function tapTile(tile) {
        if (picked === tile) {
            turnPicked();
        } else {
            picked = tile;
            party.redraw();
        }
    }

    function turnPicked() {
        if (picked !== null) {
            turns.set(picked, (turnOf(picked) + 1) % TURNS);
            party.redraw();
        }
    }

    function place() {
        if (info.canPlay && isAllowed()) {
            const tile = picked;
            picked = null;
            party.play({ tile, turn: turnOf(tile) });
        }
    }

    turnEl.addEventListener('click', turnPicked);
    placeEl.addEventListener('click', place);

    // Tapping the new tile on the board turns it too.
    fieldEl.addEventListener('click', (event) => {
        if (event.target.closest('.ghost, #plan')) {
            turnPicked();
        }
    });

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Path Tiles',
        message: 'On your turn, put one of your tiles in front of your marker. '
            + 'Everyone it touches follows their path to its end.\n'
            + 'You are out if your path leaves the board, or if you run into someone. '
            + 'You can\'t play a tile that puts you out if another one wouldn\'t.\n'
            + 'The last one left wins. If the last ones go out together, they share the win.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    // Checks that a saved game has every tile once, and that its markers are where
    // its paths lead.
    function isValidState(state, count) {
        const tiles = [...state.hands.flat(), ...state.pile, ...state.board.filter(Boolean).map(([tile]) => tile)];
        const lists = [state.hands, state.starts, state.markers, state.travel, state.lost];
        const isPlace = ({ square, point }) => square >= 0 && square < SIZE * SIZE && point >= 0 && point < 8;
        return state.count === count && lists.every((list) => list.length === count)
            && state.board.length === SIZE * SIZE
            && tiles.length === TILES.length && TILES.every((_, tile) => tiles.includes(tile))
            && state.board.every((placed) => placed === null || placed[1] in TILES[0])
            && Number.isInteger(state.moves) && state.turn in state.hands
            && state.starts.every(isPlace)
            && state.markers.every((marker, seat) => (marker === null) === (state.lost[seat] !== null)
                && (marker === null || (isPlace(marker) && state.board[marker.square] === null)))
            && state.starts.every((start, seat) => (
                trailOf(state.board, start, state.travel[seat]).length === Math.ceil(state.travel[seat])))
            && (Rules.result(state) !== null || state.hands[state.turn].length > 0);
    }

    function hear(before, { view, viewer, mode }) {
        const isNewlyOut = (seat) => view.lost[seat] && !before.view.lost[seat];
        Sound.place();
        if (mode !== 'local' && isNewlyOut(viewer)) {
            Sound.lost();
        } else if (view.lost.some((_, seat) => isNewlyOut(seat))) {
            Sound.capture();
        }
    }

    const party = Party.createGame({
        name: 'path-tiles',
        hear,
        rules: Rules,
        hasSecrets: true,
        isLong: ({ view }) => view.moves > 0,
        // Long enough to see where everyone went.
        delay: 1500,
        draw,
        chooseMove,
        describe,
        isValidState,
    });

    // Puts each player's marker beside their name.
    const scoresEl = byId('scores');
    new MutationObserver(() => {
        scoresEl.querySelectorAll('.player:not(:has(.icon))').forEach((el) => {
            el.querySelector('.player-name').insertAdjacentHTML('beforebegin', drawIcon(Number(el.dataset.seat)));
        });
    }).observe(scoresEl, { childList: true });
})();
