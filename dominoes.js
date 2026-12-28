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
            // Either end does if they show the same number, unless they lead to
            // different things.
            const isSame = !state.isCross && sides.length === 2 && ends[0] === ends[1];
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
        const seen = new Set([...view.hands[seat], ...laidTiles(view)]);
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
        const { line, spinner } = view;
        return {
            hands,
            pile: hidden,
            ends: Rules.endsOf(view),
            count: view.count,
            out: view.out,
            isCross: view.isCross,
            // The number on the double that can be played on in four ways, and which
            // of its sides along the line still need a tile before it can.
            double: Number.isInteger(spinner) ? line[spinner][0] : null,
            bare: Number.isInteger(spinner) ? [spinner === 0, spinner === line.length - 1] : [],
        };
    }

    // The tiles on the table.
    const laidTiles = ({ line, arms = [] }) => [...line, ...arms.flat()].map(([a, b]) => TILES.findIndex(
        ([low, high]) => low === Math.min(a, b) && high === Math.max(a, b)));

    const weigh = (tile) => TILES[tile][0] + TILES[tile][1];

    // Plays a round out quickly. Returns the points won, less any lost.
    function tryMove(world, seat, first) {
        const hands = world.hands.map((hand) => [...hand]);
        const pile = [...world.pile];
        let ends = world.ends && [...world.ends];
        let { double } = world;
        const bare = [...world.bare];
        const lay = (player, tile, side) => {
            hands[player].splice(hands[player].indexOf(tile), 1);
            const [low, high] = TILES[tile];
            const isFirst = !ends;
            if (isFirst) {
                ends = [low, high];
            } else {
                ends[side] = low === ends[side] ? high : low;
            }
            if (world.isCross && double === null && low === high) {
                double = low;
                bare[side] = true;
                bare[1 - side] = isFirst;
            } else if (bare[side]) {
                bare[side] = false;
                if (!bare[1 - side]) {
                    ends.push(double, double);
                }
            }
        };
        const fits = (tile) => ends.includes(TILES[tile][0]) || ends.includes(TILES[tile][1]);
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
            const sides = ends.flatMap((end, side) => (TILES[tile].includes(end) ? [side] : []));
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

    // Finds a place for every tile, one unit to each number. The middle tile is the
    // first one, or the double with arms across it. The line runs both ways from it
    // and turns back when it is wider than the given width: down on the right, and
    // up on the left. Doubles lie across it. Returns the middle, size and turn of
    // each tile, with the arms last, then of a tile that could go at each end.
    function layOut({ line, arms }, middle, width, ghosts) {
        const isDouble = ([a, b]) => a === b;
        const [a, b] = line[middle] ?? [0, 1];
        const half = a === b ? 0.5 : 1;
        const isCross = ghosts.length > 2;
        const places = [];
        places[middle] = { x: 0, y: 0, turn: a === b ? 90 : 0 };
        // With arms, each of the four keeps to its own quarter of the table.
        const limits = { most: width / 2, least: isCross ? ARM_ROOM : -width / 2 };
        const right = createArm(1, { x: half, wasDouble: a === b, ...limits });
        const left = createArm(-1, { x: half, wasDouble: a === b, ...limits });
        for (let i = middle + 1; i < line.length; i++) {
            places[i] = right(isDouble(line[i]));
        }
        for (let i = middle - 1; i >= 0; i--) {
            places[i] = left(isDouble(line[i]));
        }
        const ends = [left(ghosts[0]), right(ghosts[1])];
        if (isCross) {
            // One goes up and then right, and the other down and then left.
            [-1, 1].forEach((way, i) => {
                const next = createArm(way, {
                    x: 0, y: 1, isDown: true, most: 0.5, least: -width / 2,
                });
                places.push(...arms[i].map((tile) => next(isDouble(tile))));
                ends.push(next(ghosts[i + 2]));
            });
        }
        return { places, ends };
    }

    // How far tiles beside the arms stay from the middle.
    const ARM_ROOM = 1.6;

    // Returns a function that gives the place for the next tile, going away from
    // the middle. way is 1 to go down the table, or -1 for the opposite. x and y are
    // the middle of the edge that the next tile goes against, and least and most are
    // how far it can go across.
    function createArm(way, {
        x, y = 0, isDown = false, wasDouble = false, least, most,
    }) {
        // This is worked out as if going right and down, then turned round.
        let heading = 1;
        let depth = 0;

        const at = (px, py, turn) => ({ x: px * way, y: py * way, turn: turn + (way < 0 ? 180 : 0) });

        return (isDouble) => {
            const size = isDouble ? 1 : 2;
            const room = heading > 0 ? most - x : x - least;
            if (!isDown && size > room) {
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
    function fitLine(view, middle, ghosts) {
        const areaWidth = tableEl.clientWidth - 2 * EDGE;
        const areaHeight = tableEl.clientHeight - 2 * EDGE;
        const measure = (width) => {
            const layout = layOut(view, middle, width, ghosts);
            const bounds = boundsOf([...layout.places, ...layout.ends]);
            const unit = Math.min(LARGEST, areaWidth / bounds.width, areaHeight / bounds.height);
            return { width, unit, bounds, ...layout };
        };
        // Four ways out need more room before they can turn back.
        const narrowest = ghosts.length > 2 ? 12 : 6;
        let best = measure(Math.max(lastWidth || 8, narrowest));
        const target = best.unit * WORTH_CHANGING;
        for (let width = narrowest; width <= WIDEST; width++) {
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
        const {
            line, first, roundEnd, did, latest, spinner, arms = [],
        } = info.view;
        const armsText = arms.flatMap((arm) => (arm.length
            ? [`. Across the ${line[spinner].join('-')}: ${arm.map((tile) => tile.join('-')).join(', ')}`]
            : [])).join('');
        lineEl.setAttribute('aria-label', line.length
            ? `The line, from ${line[0][0]} to ${line[line.length - 1][1]}: ${
                line.map((tile) => tile.join('-')).join(', ')}${armsText}` : 'No tiles yet');
        endsEl.replaceChildren();
        if (!line.length) {
            lineEl.innerHTML = '';
            lastLine = '';
            return;
        }
        const isDouble = picked !== null && TILES[picked][0] === TILES[picked][1];
        const ends = Rules.endsOf(info.view);
        const middle = ends.length > 2 ? spinner : first;
        const fit = fitLine(info.view, middle, ends.map(() => isDouble));
        const { unit, bounds } = fit;
        const { clientWidth, clientHeight } = tableEl;
        const left = (clientWidth - bounds.width * unit) / 2 - bounds.left * unit;
        const top = (clientHeight - bounds.height * unit) / 2 - bounds.top * unit;
        const show = (tile, { x, y, turn }, className) => `<g class="${className}" transform="translate(${
            left + x * unit} ${top + y * unit}) rotate(${turn}) scale(${unit / 10})">${drawFace(tile)}</g>`;
        const side = latest === null ? undefined : did[latest]?.side;
        // The tiles in the order they are laid out, each with the side it is on.
        const all = [
            ...line.map((tile, i) => ({ tile, side: i === 0 ? 0 : i === line.length - 1 ? 1 : null })),
            ...arms.flatMap((arm, i) => arm.map((tile, j) => (
                { tile, side: j === arm.length - 1 ? i + 2 : null }))),
        ];
        const newest = side === undefined ? -1
            : line.length === 1 ? 0 : all.findIndex((item) => item.side === side);
        const key = JSON.stringify([line, arms]);
        const isFresh = key !== lastLine;
        lastLine = key;
        const tiles = all.map(({ tile }, i) => {
            const isNewest = i === newest && !roundEnd;
            // The left arm is laid out from the middle, so its tiles face the other way.
            const faces = i < middle ? [tile[1], tile[0]] : tile;
            return show(faces, fit.places[i],
                [isNewest && 'latest', isNewest && isFresh && 'fresh'].filter(Boolean).join(' '));
        });
        const ghosts = picked === null ? [] : fit.ends.map((place, end) => {
            if (!TILES[picked].includes(ends[end])) {
                return '';
            }
            addEnd(end, { x: left + place.x * unit, y: top + place.y * unit, turn: place.turn }, unit);
            const number = ends[end];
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
            Rules.endsOf(info.view)[side]} ${
            ['at the start', 'at the end', 'above the double', 'below the double'][side]}`);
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
            && laidTiles(info.view).length === laidTiles(next.view).length;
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
            return 'Tap where to play it.';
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
        } else if (move.length > 1) {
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
            + `The first to ${Rules.TARGET} points wins the game.\n`
            + 'With Four-Way Double, the first double can be played on in four ways: along the line, '
            + 'and then across it too once it has a tile on both sides.',
        buttons: [{ label: 'Close' }],
    }));

    // ----- Starting -----

    // Checks that a saved game has every tile once, in a line that joins up.
    function isValidState(state, count) {
        const isCount = (value) => Number.isInteger(value) && value >= 0;
        const lists = [state.hands, state.scores, state.out, state.did, state.lacks];
        const laid = laidTiles(state);
        const { arms = [], spinner = null } = state;
        const isDouble = spinner === null || state.line[spinner][0] === state.line[spinner][1];
        const all = [...state.hands.flat(), ...state.pile, ...laid];
        return state.count === count && lists.every((list) => list.length === count)
            && all.length === TILES.length && TILES.every((_, tile) => all.includes(tile))
            && state.line.every((tile, i) => i === 0 || state.line[i - 1][1] === tile[0])
            && isDouble && (spinner !== null || !arms.flat().length)
            && arms.every((arm) => arm.every((tile, i) => (
                tile[0] === (i ? arm[i - 1][1] : state.line[spinner][0]))))
            && state.scores.every(isCount) && isCount(state.turn) && state.turn < count
            && isCount(state.lead) && state.lead < count && isCount(state.drawn) && isCount(state.round)
            && isCount(state.first) && state.first <= Math.max(0, state.line.length - 1)
            && state.out.every((isOut) => isOut === false)
            && state.did.every((did) => did === null || did.tile === null || did.tile in TILES)
            && (state.latest === null || (isCount(state.latest) && state.latest < count))
            && (state.roundEnd === null || state.roundEnd.counts.length === count)
            && Boolean(Rules.view(state, 0, false));
    }

    function hear({ view: before }, { view, viewer, mode }) {
        if (view.round !== before.round) {
            Sound.card(5);
            return;
        }
        if (laidTiles(view).length > laidTiles(before).length) {
            Sound.place();
        } else if (view.pile < before.pile) {
            Sound.card();
        } else if (view.latest !== null && view.did[view.latest]?.passed) {
            Sound.pass();
        }
        if (view.roundEnd && !before.roundEnd) {
            const { winner } = view.roundEnd;
            (mode === 'local' || winner === viewer ? Sound.good : Sound.lost)();
        } else if (view.sizes.some((size, seat) => size === 1 && before.sizes[seat] > 1)) {
            // Someone is about to go out.
            Sound.alert();
        }
    }

    const party = Party.createGame({
        name: 'dominoes',
        hear,
        // Looking at the end of a round isn't a turn.
        isTurn: ({ view, canPlay }) => canPlay && !view.roundEnd,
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
