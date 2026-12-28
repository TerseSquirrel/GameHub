(() => {
    'use strict';

    const Rules = globalThis.DominoesRules;
    const { TILES } = Rules;

    const byId = (id) => document.getElementById(id);
    const modeEl = byId('mode');
    const rivalsEl = byId('rivals');
    const tableEl = byId('table');
    const lineEl = byId('line');
    const endsEl = byId('ends');
    const handEl = byId('hand');
    const summaryEl = byId('summary');

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const nameTile = (tile) => TILES[tile].join('-');

    // ----- Computer player -----

    // How many ways the hidden tiles are dealt out to try each move.
    const WORLDS = 160;
    // How often a player in a trial round just plays their heaviest tile.
    const GREED = 0.6;

    function movesFor(state, hand) {
        const ends = Rules.endsOf(state);
        return hand.flatMap((tile) => {
            const sides = Rules.sidesFor(state, tile);
            // Either end does if they show the same number.
            const isSame = sides.length === 2 && ends[0] === ends[1];
            return (isSame ? [shortSide(state)] : sides).map((side) => ({ tile, side }));
        });
    }

    // The end with fewer tiles, to keep the line even.
    const shortSide = ({ line, first }) => (first < line.length - 1 - first ? 0 : 1);

    function chooseMove(view, seat, level) {
        if (view.roundEnd) {
            return waitForNext();
        }
        const moves = movesFor(view, view.hands[seat]);
        if (!moves.length) {
            return 'draw';
        }
        if (level === 'easy' || moves.length === 1) {
            return pickOne(moves);
        }
        const totals = moves.map(() => 0);
        for (let i = 0; i < WORLDS; i++) {
            const world = guessWorld(view, seat);
            moves.forEach((move, j) => {
                totals[j] += tryMove(world, seat, move);
            });
        }
        return moves[totals.indexOf(Math.max(...totals))];
    }

    // Deals the tiles this player can't see at random, but keeps to what the
    // others have shown they don't have, where it can.
    function guessWorld(view, seat) {
        const seen = new Set([
            ...view.hands[seat],
            ...view.line.map(([a, b]) => TILES.findIndex(
                ([low, high]) => low === Math.min(a, b) && high === Math.max(a, b))),
        ]);
        const hidden = TILES.map((_, tile) => tile).filter((tile) => !seen.has(tile))
            .map((tile) => ({ tile, order: Math.random() }))
            .sort((a, b) => a.order - b.order)
            .map(({ tile }) => tile);
        const hands = view.sizes.map((size, i) => {
            if (i === seat) {
                return view.hands[seat];
            }
            const hand = [];
            while (hand.length < size) {
                const place = hidden.findIndex(
                    (tile) => !TILES[tile].some((number) => view.lacks[i].includes(number)));
                hand.push(...hidden.splice(Math.max(place, 0), 1));
            }
            return hand;
        });
        return {
            hands, pile: hidden, ends: Rules.endsOf(view), count: view.count, out: view.out,
        };
    }

    const weigh = (tile) => TILES[tile][0] + TILES[tile][1];

    // Plays a round out quickly. Returns the points won, less any lost.
    function tryMove(world, seat, first) {
        const hands = world.hands.map((hand) => [...hand]);
        const pile = [...world.pile];
        let ends = world.ends && [...world.ends];
        const lay = (player, tile, side) => {
            hands[player].splice(hands[player].indexOf(tile), 1);
            const [low, high] = TILES[tile];
            if (!ends) {
                ends = [low, high];
            } else {
                ends[side] = low === ends[side] ? high : low;
            }
        };
        const fits = (tile) => TILES[tile][0] === ends[0] || TILES[tile][1] === ends[0]
            || TILES[tile][0] === ends[1] || TILES[tile][1] === ends[1];
        lay(seat, first.tile, first.side);
        let player = seat;
        let passes = 0;
        while (hands[player].length && passes < world.count) {
            player = (player + 1) % world.count;
            if (world.out[player]) {
                passes++;
                continue;
            }
            let open = hands[player].filter(fits);
            while (!open.length && pile.length) {
                const tile = pile.pop();
                hands[player].push(tile);
                open = fits(tile) ? [tile] : [];
            }
            if (!open.length) {
                passes++;
                continue;
            }
            passes = 0;
            const tile = Math.random() < GREED
                ? open.reduce((best, other) => (weigh(other) > weigh(best) ? other : best))
                : pickOne(open);
            const sides = [0, 1].filter((side) => TILES[tile].includes(ends[side]));
            lay(player, tile, pickOne(sides));
        }
        const counts = hands.map(Rules.pipsOf);
        const all = counts.reduce((sum, count) => sum + count, 0);
        const playing = counts.map((_, i) => i).filter((i) => !world.out[i]);
        const lowest = Math.min(...playing.map((i) => counts[i]));
        const winners = playing.filter((i) => counts[i] === lowest);
        if (winners.length > 1) {
            return 0;
        }
        const points = all - 2 * lowest;
        return winners[0] === seat ? points : -points;
    }

    // ----- The next round -----

    // If a computer played last it is the one to deal, when the person is ready.
    let dealNext = null;

    function waitForNext() {
        return new Promise((resolve) => {
            dealNext = () => resolve('next');
        });
    }

    function goOn() {
        if (dealNext) {
            dealNext();
            dealNext = null;
        } else {
            party.play('next');
        }
    }

    // ----- Laying out the line -----

    // Finds a place for every tile, one unit to each number. The first tile is in
    // the middle. The line runs both ways from it and turns back when it is wider
    // than the given width: down on the right, and up on the left. Doubles lie
    // across it. Returns the middle, size and turn of each tile, then of a tile
    // that could go at each end.
    function layOut(line, first, width, ghosts) {
        const [a, b] = line[first] ?? [0, 1];
        const half = a === b ? 0.5 : 1;
        const places = [];
        places[first] = { x: 0, y: 0, turn: a === b ? 90 : 0 };
        const right = createArm(1, half, a === b, width);
        const left = createArm(-1, half, a === b, width);
        for (let i = first + 1; i < line.length; i++) {
            places[i] = right(line[i][0] === line[i][1]);
        }
        for (let i = first - 1; i >= 0; i--) {
            places[i] = left(line[i][0] === line[i][1]);
        }
        return { places, ends: [left(ghosts[0]), right(ghosts[1])] };
    }

    // Returns a function that gives the place for the next tile, going away from
    // the middle. way is 1 to start to the right and then go down, or -1 for the
    // opposite.
    function createArm(way, half, startsDouble, width) {
        // This is worked out as if going right and down, then turned round.
        let heading = 1;
        // The middle of the edge that the next tile goes against.
        let x = half;
        let y = 0;
        let isDown = false;
        let depth = 0;
        let wasDouble = startsDouble;

        const at = (px, py, turn) => ({ x: px * way, y: py * way, turn: turn + (way < 0 ? 180 : 0) });

        return (isDouble) => {
            const size = isDouble ? 1 : 2;
            if (!isDown && heading * x + size > width / 2) {
                // Go down from under the last number.
                isDown = true;
                depth = 0;
                x -= heading * 0.5;
                y += wasDouble ? 1 : 0.5;
            } else if (isDown && depth >= 2 && !isDouble) {
                // Turn back, with the first number under the end of the last tile.
                isDown = false;
                heading = -heading;
                const place = at(x + heading * 0.5, y + 0.5, heading > 0 ? 0 : 180);
                y += 0.5;
                x += heading * 1.5;
                wasDouble = false;
                return place;
            }
            wasDouble = isDouble;
            if (isDown) {
                const place = at(x, y + size / 2, isDouble ? 0 : 90);
                y += size;
                depth += size;
                return place;
            }
            const place = at(x + heading * size / 2, y, isDouble ? 90 : heading > 0 ? 0 : 180);
            x += heading * size;
            return place;
        };
    }

    // A tile is two units by one, or the other way when it is upright.
    function boundsOf(places) {
        const reach = places.map(({ x, y, turn }) => {
            const isUpright = turn % 180 !== 0;
            return { x, y, w: isUpright ? 0.5 : 1, h: isUpright ? 1 : 0.5 };
        });
        const left = Math.min(...reach.map(({ x, w }) => x - w));
        const top = Math.min(...reach.map(({ y, h }) => y - h));
        const right = Math.max(...reach.map(({ x, w }) => x + w));
        const bottom = Math.max(...reach.map(({ y, h }) => y + h));
        return { left, top, width: right - left, height: bottom - top };
    }

    // In pixels for each number.
    const LARGEST = 34;
    const EDGE = 6;
    const WIDEST = 40;
    // How much better a new shape must be before the line is laid out again.
    const WORTH_CHANGING = 1.12;
    let lastWidth = 0;

    // Tries different widths for the one that shows the tiles largest.
    function fitLine(line, first, ghosts) {
        const areaWidth = tableEl.clientWidth - 2 * EDGE;
        const areaHeight = tableEl.clientHeight - 2 * EDGE;
        const measure = (width) => {
            const layout = layOut(line, first, width, ghosts);
            const bounds = boundsOf([...layout.places, ...layout.ends]);
            const unit = Math.min(LARGEST, areaWidth / bounds.width, areaHeight / bounds.height);
            return { width, unit, bounds, ...layout };
        };
        let best = measure(lastWidth || 8);
        const target = best.unit * WORTH_CHANGING;
        for (let width = 6; width <= WIDEST; width++) {
            const other = measure(width);
            if (other.unit > Math.max(best.unit, target)) {
                best = other;
            }
        }
        lastWidth = best.width;
        return best;
    }

    // ----- Pictures -----

    const PIPS = [
        [], [[0, 0]], [[-1, -1], [1, 1]], [[-1, -1], [0, 0], [1, 1]],
        [[-1, -1], [1, -1], [-1, 1], [1, 1]], [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
        [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]],
    ];

    // A tile lying down, ten units to a number, around the middle.
    function drawFace([a, b], isUpright = false) {
        const half = (number, x) => PIPS[number].map(([px, py]) => {
            // The pips of a six run along the tile's short side.
            const [dx, dy] = number === 6 ? [px, py] : [py, px];
            return `<circle class="pip" cx="${x + dx * 2.6}" cy="${dy * 2.6}" r="1.25"/>`;
        }).join('');
        return `<g class="tile-front"${isUpright ? ' transform="rotate(90)"' : ''}>
            <rect class="face" x="-9.6" y="-4.6" width="19.2" height="9.2" rx="1.4"/>
            <path class="bar" d="M0-3.4V3.4"/>${half(a, -5)}${half(b, 5)}</g>`;
    }

    const drawTile = (tile, isUpright = false) => `<svg class="tile-front" viewBox="${
        isUpright ? '-5 -10 10 20' : '-10 -5 20 10'}" aria-hidden="true">${
        drawFace(TILES[tile], isUpright)}</svg>`;

    // ----- Page state -----

    let info = null;
    // A tile that fits both ends, while choosing one.
    let picked = null;
    // What the line looked like, to only fade in a new tile once.
    let lastLine = '';

    const myHand = () => info.view.hands[info.viewer] || [];
    const canPlayNow = () => info.canPlay && !info.view.roundEnd;

    // ----- Drawing -----

    function drawLine() {
        const { line, first, roundEnd, did, latest } = info.view;
        lineEl.setAttribute('aria-label', line.length
            ? `The line, from ${line[0][0]} to ${line[line.length - 1][1]}: ${
                line.map((tile) => tile.join('-')).join(', ')}` : 'No tiles yet');
        endsEl.replaceChildren();
        if (!line.length) {
            lineEl.innerHTML = '';
            lastLine = '';
            return;
        }
        const isDouble = picked !== null && TILES[picked][0] === TILES[picked][1];
        const fit = fitLine(line, first, [isDouble, isDouble]);
        const { unit, bounds } = fit;
        const { clientWidth, clientHeight } = tableEl;
        const left = (clientWidth - bounds.width * unit) / 2 - bounds.left * unit;
        const top = (clientHeight - bounds.height * unit) / 2 - bounds.top * unit;
        const show = (tile, { x, y, turn }, className) => `<g class="${className}" transform="translate(${
            left + x * unit} ${top + y * unit}) rotate(${turn}) scale(${unit / 10})">${drawFace(tile)}</g>`;
        const side = latest === null ? undefined : did[latest]?.side;
        const newest = side === undefined ? -1 : side === 0 ? 0 : line.length - 1;
        const key = JSON.stringify(line);
        const isFresh = key !== lastLine;
        lastLine = key;
        const tiles = line.map((tile, i) => {
            const isNewest = i === newest && !roundEnd;
            // The left arm is laid out from the middle, so its tiles face the other way.
            const faces = i < first ? [tile[1], tile[0]] : tile;
            return show(faces, fit.places[i],
                [isNewest && 'latest', isNewest && isFresh && 'fresh'].filter(Boolean).join(' '));
        });
        const ghosts = picked === null ? [] : fit.ends.map((place, end) => {
            addEnd(end, { x: left + place.x * unit, y: top + place.y * unit, turn: place.turn }, unit);
            const number = Rules.endsOf(info.view)[end];
            const [low, high] = TILES[picked];
            return show(low === number ? [low, high] : [high, low], place, 'ghost');
        });
        lineEl.innerHTML = `<svg aria-hidden="true">${tiles.join('')}${ghosts.join('')}</svg>`;
    }

    // With more tiles than this, a hand gets more room for a second row.
    const MANY = 9;
    // Fingers need at least this many pixels.
    const TOUCH_SIZE = 44;

    function addEnd(side, { x, y, turn }, unit) {
        const isUpright = turn % 180 !== 0;
        const width = Math.max(TOUCH_SIZE, unit * (isUpright ? 1 : 2) + 6);
        const height = Math.max(TOUCH_SIZE, unit * (isUpright ? 2 : 1) + 6);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'end';
        const place = (middle, size, room) => Math.min(Math.max(middle - size / 2, 1), room - size - 1);
        button.style.left = `${place(x, width, tableEl.clientWidth)}px`;
        button.style.top = `${place(y, height, tableEl.clientHeight)}px`;
        button.style.width = `${width}px`;
        button.style.height = `${height}px`;
        button.setAttribute('aria-label', `Play ${nameTile(picked)} on the ${
            Rules.endsOf(info.view)[side]}`);
        button.addEventListener('click', () => playTile(picked, side));
        endsEl.append(button);
    }

    // Their last turn: how many they drew, and what they played.
    function drawDid(did) {
        if (!did) {
            return '';
        }
        return `<span class="did">${did.drew ? `+${did.drew}` : ''}${
            did.passed ? ' pass' : did.tile === null ? '' : drawTile(did.tile)}</span>`;
    }

    function describeDid(did) {
        if (!did) {
            return '';
        }
        const drew = did.drew ? `drew ${did.drew}` : '';
        const then = did.passed ? 'passed' : did.tile === null ? '' : `played ${nameTile(did.tile)}`;
        return [drew, then].filter(Boolean).join(' and ');
    }

    function drawRivals() {
        const {
            view: {
                sizes, did, out, pile, turn, roundEnd,
            }, names, viewer, count,
        } = info;
        rivalsEl.replaceChildren();
        for (let i = 1; i < count; i++) {
            const seat = (viewer + i) % count;
            const el = document.createElement('div');
            el.className = 'rival';
            el.classList.toggle('next', !info.result && !roundEnd && seat === turn);
            el.classList.toggle('gone', out[seat]);
            el.setAttribute('role', 'img');
            el.setAttribute('aria-label', out[seat] ? `${names[seat]} left`
                : `${names[seat]}: ${sizes[seat]} tiles. ${describeDid(did[seat])}`);
            el.innerHTML = `<div class="rival-name"></div><div class="rival-row">${
                out[seat] ? 'left' : `<span class="tile-back"></span>${sizes[seat]}${drawDid(did[seat])}`}</div>`;
            el.querySelector('.rival-name').textContent = names[seat];
            rivalsEl.append(el);
        }
        const canDraw = canPlayNow() && pile > 0 && !Rules.canPlayFrom(info.view, myHand());
        const pileEl = document.createElement('button');
        pileEl.type = 'button';
        pileEl.className = 'pile';
        pileEl.disabled = !canDraw;
        pileEl.innerHTML = `<div>${canDraw ? 'Draw' : 'Pile'}</div><div class="rival-row">
            <span class="tile-back"></span>${pile}</div>`;
        pileEl.setAttribute('aria-label', `${canDraw ? 'Draw a tile' : 'Pile'}, ${pile} left`);
        pileEl.addEventListener('click', () => party.play('draw'));
        rivalsEl.append(pileEl);
    }

    function drawHand() {
        const hand = [...myHand()].sort((a, b) => a - b);
        handEl.classList.toggle('many', hand.length > MANY);
        const width = handEl.clientWidth - 8;
        const height = handEl.clientHeight - 12;
        // As many rows as makes the tiles largest.
        const sizeFor = (rows) => Math.min(
            Math.floor(width / Math.ceil(hand.length / rows)), Math.floor(height / rows / 2));
        const size = Math.max(sizeFor(1), sizeFor(2), sizeFor(3));
        handEl.style.setProperty('--tile-width', `${size}px`);
        const focused = document.activeElement?.dataset?.tile;
        handEl.replaceChildren(...hand.map((tile) => {
            const isOpen = canPlayNow() && Rules.sidesFor(info.view, tile).length > 0;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'hand-tile';
            button.dataset.tile = tile;
            button.classList.toggle('open', isOpen);
            button.classList.toggle('shut', canPlayNow() && !isOpen);
            button.classList.toggle('picked', tile === picked);
            button.setAttribute('aria-label', `${nameTile(tile)}${isOpen ? ', fits' : ''}`);
            button.setAttribute('aria-pressed', tile === picked);
            button.innerHTML = drawTile(tile, true);
            button.addEventListener('click', () => tapTile(tile));
            return button;
        }));
        if (focused) {
            handEl.querySelector(`[data-tile="${focused}"]`)?.focus();
        }
    }

    // Who has what left at the end of a round.
    function drawSummary() {
        const {
            view: {
                roundEnd, hands, out, scores, you,
            }, names, result, viewer,
        } = info;
        summaryEl.replaceChildren(...names.map((name, seat) => {
            const row = document.createElement('div');
            row.className = 'summary-row';
            row.classList.toggle('winner', seat === roundEnd.winner);
            row.innerHTML = `<span class="rival-name"></span><span class="summary-tiles">${
                (hands[seat] || []).map((tile) => drawTile(tile)).join('')}</span><span>${
                out[seat] ? 'left' : `${roundEnd.counts[seat]} pips, ${scores[seat]} points`}</span>`;
            row.querySelector('.rival-name').textContent = name;
            return row;
        }));
        if (!result && you === viewer) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'game-button';
            button.textContent = 'Next Round';
            button.addEventListener('click', goOn);
            summaryEl.append(button);
        }
    }

    function draw(next) {
        const isSame = info?.view.turn === next.view.turn && info.view.round === next.view.round
            && info.view.line.length === next.view.line.length;
        info = next;
        if (!isSame || !canPlayNow() || !myHand().includes(picked)) {
            picked = null;
        }
        const isOver = Boolean(info.view.roundEnd);
        if (!isOver) {
            dealNext = null;
        }
        rivalsEl.hidden = isOver;
        handEl.hidden = isOver;
        summaryEl.hidden = !isOver;
        if (isOver) {
            drawSummary();
        } else {
            drawRivals();
            drawHand();
        }
        drawLine();
    }

    // ----- Words -----

    function describe({ view, result, names }) {
        if (result) {
            return undefined;
        }
        if (!view.roundEnd) {
            const name = names[view.turn];
            return name === 'You' ? 'Your turn.' : `${name}'s turn.`;
        }
        const { winner, gained, isBlocked } = view.roundEnd;
        const points = `${gained} ${gained === 1 ? 'point' : 'points'}`;
        const isYou = names[winner] === 'You';
        if (winner === null) {
            return 'Nobody can play, and it\'s a tie. No points.';
        }
        return isBlocked
            ? `Nobody can play. ${names[winner]} ${isYou ? 'have' : 'has'} the fewest pips: ${points}.`
            : `${names[winner]} went out for ${points}.`;
    }

    function note({ view, result, names, canPlay, viewer }) {
        if (view.roundEnd || result) {
            return '';
        }
        if (canPlay && !Rules.canPlayFrom(view, view.hands[viewer])) {
            return 'Nothing fits, so draw a tile.';
        }
        if (canPlay && picked !== null) {
            return 'Tap an end of the line.';
        }
        const done = view.latest === null ? '' : describeDid(view.did[view.latest]);
        return done ? `${names[view.latest]} ${done}.`
            : canPlay && !view.line.length ? 'Play any tile.' : '';
    }

    // ----- Input -----

    function playTile(tile, side) {
        picked = null;
        party.play({ tile, side });
    }

    function tapTile(tile) {
        const move = canPlayNow() ? movesFor(info.view, [tile]) : [];
        if (move.length === 1) {
            playTile(tile, move[0].side);
        } else if (move.length === 2) {
            picked = picked === tile ? null : tile;
            party.redraw();
        }
    }

    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Dominoes',
        message: 'Take turns adding a tile to either end of the line. The numbers that touch must match.\n'
            + 'If nothing fits, draw until something does. If the pile is empty, you pass.\n'
            + 'Play all your tiles to win the round, and score the pips the others have left. '
            + 'If nobody can play, the fewest pips wins, less your own.\n'
            + `The first to ${Rules.TARGET} points wins the game.`,
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    // Checks that a saved game has every tile once, in a line that joins up.
    function isValidState(state, count) {
        const isCount = (value) => Number.isInteger(value) && value >= 0;
        const lists = [state.hands, state.scores, state.out, state.did, state.lacks];
        const laid = state.line.map((tile) => TILES.findIndex(
            ([low, high]) => low === Math.min(...tile) && high === Math.max(...tile)));
        const all = [...state.hands.flat(), ...state.pile, ...laid];
        return state.count === count && lists.every((list) => list.length === count)
            && all.length === TILES.length && TILES.every((_, tile) => all.includes(tile))
            && state.line.every((tile, i) => i === 0 || state.line[i - 1][1] === tile[0])
            && state.scores.every(isCount) && isCount(state.turn) && state.turn < count
            && isCount(state.lead) && state.lead < count && isCount(state.drawn) && isCount(state.round)
            && isCount(state.first) && state.first <= Math.max(0, state.line.length - 1)
            && state.out.every((isOut) => isOut === false)
            && state.did.every((did) => did === null || did.tile === null || did.tile in TILES)
            && (state.latest === null || (isCount(state.latest) && state.latest < count))
            && (state.roundEnd === null || state.roundEnd.counts.length === count)
            && Boolean(Rules.view(state, 0, false));
    }

    const party = Party.createGame({
        name: 'dominoes',
        rules: Rules,
        hasSecrets: true,
        isLong: true,
        delay: 1000,
        score: ({ view }, seat) => view.scores[seat],
        draw,
        chooseMove,
        describe,
        note,
        isValidState,
    });

    new ResizeObserver(() => {
        if (info) {
            party.redraw();
        }
    }).observe(byId('board'));
})();
