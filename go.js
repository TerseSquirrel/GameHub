(() => {
    'use strict';

    const Rules = globalThis.GoRules;
    const { SIZE, KOMI } = Rules;
    const POINTS = SIZE * SIZE;

    const pointsEl = document.getElementById('points');
    const passEl = document.getElementById('pass');
    const agreeEl = document.getElementById('agree');
    const resumeEl = document.getElementById('resume');
    const hintEl = document.getElementById('hint');

    // ----- Fast board -----

    // The computer plays thousands of games to their end for each move, so it has
    // its own quick board. It has a border all around, so a spot on it is a row
    // times WIDTH plus a column, both from 1. Colors are 1 and 2 for the seats.
    const WIDTH = SIZE + 1;
    const SPOTS = WIDTH * (SIZE + 2) + 1;
    const EMPTY = 0;
    const BORDER = 3;
    const PASS = 0;

    const SIDES = [-WIDTH, -1, 1, WIDTH];
    const CORNERS = [-WIDTH - 1, -WIDTH + 1, WIDTH - 1, WIDTH + 1];
    const AROUND = [-WIDTH - 1, -WIDTH, -WIDTH + 1, 1, WIDTH + 1, WIDTH, WIDTH - 1, -1];

    const toSpot = (cell) => (Math.floor(cell / SIZE) + 1) * WIDTH + (cell % SIZE) + 1;
    const toCell = (spot) => (Math.floor(spot / WIDTH) - 1) * SIZE + (spot % WIDTH) - 1;
    const randomBelow = (count) => Math.floor(Math.random() * count);

    // Stones that are joined share a head. next goes around them in a loop. For
    // each head, libs counts its empty neighbors, once for each stone they touch.
    // The sums of those spots and of their squares then tell if they are all the
    // same spot, without having to look for them.
    function emptyBoard() {
        const board = {
            color: new Uint8Array(SPOTS).fill(BORDER),
            head: new Uint8Array(SPOTS),
            next: new Uint8Array(SPOTS),
            libs: new Int32Array(SPOTS),
            sums: new Int32Array(SPOTS),
            squares: new Int32Array(SPOTS),
            empty: new Uint8Array(POINTS),
            emptyAt: new Uint8Array(SPOTS),
            emptyCount: 0,
            ko: 0,
            turn: 1,
            last: PASS,
        };
        for (let cell = 0; cell < POINTS; cell++) {
            addEmpty(board, toSpot(cell));
        }
        return board;
    }

    function copyBoard(board) {
        const copy = { ...board };
        for (const name of ['color', 'head', 'next', 'libs', 'sums', 'squares', 'empty', 'emptyAt']) {
            copy[name] = board[name].slice();
        }
        return copy;
    }

    function addEmpty(board, spot) {
        board.color[spot] = EMPTY;
        board.emptyAt[spot] = board.emptyCount;
        board.empty[board.emptyCount++] = spot;
    }

    function addLiberty(board, head, spot, sign) {
        board.libs[head] += sign;
        board.sums[head] += sign * spot;
        board.squares[head] += sign * spot * spot;
    }

    // Whether joined stones have just one empty point left.
    const inAtari = ({ libs, sums, squares }, head) => (
        libs[head] * squares[head] === sums[head] * sums[head]);
    const lastLiberty = ({ libs, sums }, head) => sums[head] / libs[head];

    function isLegal(board, spot, color) {
        if (spot === board.ko) {
            return false;
        }
        for (const side of SIDES) {
            const near = board.color[spot + side];
            if (near === EMPTY || (near !== BORDER
                && (near === color) !== inAtari(board, board.head[spot + side]))) {
                return true;
            }
        }
        return false;
    }

    // Plays a legal move for whoever's turn it is.
    function playSpot(board, spot) {
        const { color, head, next } = board;
        const mine = board.turn;
        board.turn = 3 - mine;
        board.last = spot;
        board.ko = 0;
        if (spot === PASS) {
            return;
        }
        color[spot] = mine;
        const moved = board.empty[--board.emptyCount];
        board.empty[board.emptyAt[spot]] = moved;
        board.emptyAt[moved] = board.emptyAt[spot];

        head[spot] = spot;
        next[spot] = spot;
        board.libs[spot] = 0;
        board.sums[spot] = 0;
        board.squares[spot] = 0;
        for (const side of SIDES) {
            const near = spot + side;
            if (color[near] === EMPTY) {
                addLiberty(board, spot, near, 1);
            } else if (color[near] !== BORDER) {
                addLiberty(board, head[near], spot, -1);
            }
        }
        let captured = 0;
        let capturedAt = 0;
        for (const side of SIDES) {
            const near = spot + side;
            if (color[near] === mine) {
                join(board, head[near], head[spot]);
            } else if (color[near] === 3 - mine && board.libs[head[near]] === 0) {
                captured += remove(board, near);
                capturedAt = near;
            }
        }
        if (captured === 1 && next[spot] === spot && board.libs[spot] === 1) {
            board.ko = capturedAt;
        }
    }

    function join(board, from, to) {
        if (from === to) {
            return;
        }
        const { head, next } = board;
        for (const name of ['libs', 'sums', 'squares']) {
            board[name][to] += board[name][from];
        }
        let spot = from;
        do {
            head[spot] = to;
            spot = next[spot];
        } while (spot !== from);
        [next[from], next[to]] = [next[to], next[from]];
    }

    function remove(board, from) {
        const { color, head, next } = board;
        let count = 0;
        let spot = from;
        do {
            addEmpty(board, spot);
            for (const side of SIDES) {
                const near = spot + side;
                if (color[near] !== EMPTY && color[near] !== BORDER) {
                    addLiberty(board, head[near], spot, 1);
                }
            }
            count++;
            spot = next[spot];
        } while (spot !== from);
        return count;
    }

    // An empty point inside a color's own stones, which it shouldn't fill.
    function isEye({ color }, spot, mine) {
        for (const side of SIDES) {
            if (color[spot + side] !== mine && color[spot + side] !== BORDER) {
                return false;
            }
        }
        let bad = 0;
        let atEdge = 0;
        for (const corner of CORNERS) {
            if (color[spot + corner] === 3 - mine) {
                bad++;
            } else if (color[spot + corner] === BORDER) {
                atEdge = 1;
            }
        }
        return bad + atEdge < 2;
    }

    function fromState({ cells, last }, turn) {
        const board = emptyBoard();
        cells.forEach((seat, cell) => {
            if (seat !== null) {
                board.turn = seat + 1;
                playSpot(board, toSpot(cell));
            }
        });
        board.turn = turn + 1;
        board.ko = 0;
        board.last = Number.isInteger(last) ? toSpot(last) : PASS;
        return board;
    }

    // ----- Playing a game to its end -----

    // Well known good shapes around a move in the middle. X and O are the two
    // colors, either way around. A small x is anything but X, a small o anything
    // but O, ? anything at all, and a space is off the board.
    const SHAPES = [
        'XOX...???', 'XO....?.?', 'XO?X..x.?', '.O.X.....', 'XO?O.o?o?', 'XO?O.X???',
        '?X?O.Oooo', 'OX?o.O???', 'X.?O.?   ', 'OX?X.O   ', '?X?x.O   ', '?XOx.x   ', '?OXX.O   ',
    ];
    const SHAPE_LETTERS = {
        '.': [0], X: [1], O: [2], ' ': [3], x: [0, 2, 3], o: [0, 1, 3], '?': [0, 1, 2, 3],
    };
    // Where AROUND is in a shape's text.
    const SHAPE_ORDER = [0, 1, 2, 5, 8, 7, 6, 3];

    let shapeTable = null;

    // Marks every surrounding that fits a shape, turned and flipped every way.
    function makeShapeTable() {
        const table = new Uint8Array(4 ** 8);
        const mark = (letters, i, code) => {
            if (i === letters.length) {
                table[code] = 1;
                return;
            }
            for (const color of letters[i]) {
                mark(letters, i + 1, code | (color << (2 * i)));
            }
        };
        const swapped = { 1: 2, 2: 1 };
        for (const shape of SHAPES) {
            const letters = SHAPE_ORDER.map((at) => SHAPE_LETTERS[shape[at]]);
            for (const way of [letters, [...letters].reverse()]) {
                for (let turn = 0; turn < 8; turn += 2) {
                    // Reversing leaves the corners one place out.
                    const shift = way === letters ? turn : turn + 7;
                    const turned = way.map((_, i) => way[(i + shift) % 8]);
                    mark(turned, 0, 0);
                    mark(turned.map((list) => list.map((color) => swapped[color] ?? color)), 0, 0);
                }
            }
        }
        return table;
    }

    function hasShape({ color }, spot) {
        let code = 0;
        for (let i = 0; i < 8; i++) {
            code |= color[spot + AROUND[i]] << (2 * i);
        }
        return shapeTable[code] === 1;
    }

    // Whether joined stones would be left in atari by their own move.
    function isSelfAtari(board, spot, mine) {
        let free = 0;
        let freeAt = 0;
        for (const side of SIDES) {
            const near = spot + side;
            const color = board.color[near];
            if (color === EMPTY) {
                free++;
                freeAt = near;
            } else if (color === 3 - mine && inAtari(board, board.head[near])) {
                return false;
            }
        }
        if (free > 1) {
            return false;
        }
        for (const side of SIDES) {
            const near = spot + side;
            if (board.color[near] !== mine) {
                continue;
            }
            const head = board.head[near];
            // Takes away the point itself, then sees if just one other is left.
            let libs = board.libs[head];
            let sum = board.sums[head];
            let square = board.squares[head];
            for (const other of SIDES) {
                if (board.color[spot + other] === mine && board.head[spot + other] === head) {
                    libs--;
                    sum -= spot;
                    square -= spot * spot;
                }
            }
            if (libs > 0 && (libs * square !== sum * sum || (free === 1 && sum / libs !== freeAt))) {
                return false;
            }
        }
        return true;
    }

    const CAPTURE_CHANCE = 0.9;
    const SHAPE_CHANCE = 0.95;

    // A spot that captures or saves stones beside the last move, or PASS.
    function urgentSpot(board) {
        const { color, head, last, turn } = board;
        if (color[last] === 3 - turn && inAtari(board, head[last])) {
            return lastLiberty(board, head[last]);
        }
        for (const side of SIDES) {
            const near = last + side;
            if (color[near] === turn && inAtari(board, head[near])) {
                const spot = lastLiberty(board, head[near]);
                if (!isSelfAtari(board, spot, turn)) {
                    return spot;
                }
            }
        }
        return PASS;
    }

    function shapeSpot(board) {
        const from = randomBelow(8);
        for (let i = 0; i < 8; i++) {
            const spot = board.last + AROUND[(from + i) % 8];
            if (board.color[spot] === EMPTY && hasShape(board, spot)
                && isLegal(board, spot, board.turn) && !isSelfAtari(board, spot, board.turn)) {
                return spot;
            }
        }
        return PASS;
    }

    function randomSpot(board) {
        const { empty, emptyCount, turn } = board;
        const from = emptyCount ? randomBelow(emptyCount) : 0;
        for (let i = 0; i < emptyCount; i++) {
            const spot = empty[(from + i) % emptyCount];
            if (!isEye(board, spot, turn) && isLegal(board, spot, turn)) {
                return spot;
            }
        }
        return PASS;
    }

    function likelySpot(board) {
        if (board.last !== PASS) {
            const spot = Math.random() < CAPTURE_CHANCE ? urgentSpot(board) : PASS;
            if (spot !== PASS && isLegal(board, spot, board.turn)) {
                return spot;
            }
            const shape = Math.random() < SHAPE_CHANCE ? shapeSpot(board) : PASS;
            if (shape !== PASS) {
                return shape;
            }
        }
        return randomSpot(board);
    }

    // Plays until neither side has a move left. first, if given, gets the color
    // that was first to play on each spot.
    function finish(board, first) {
        for (let moves = 0, passes = 0; moves < POINTS * 3 && passes < 2; moves++) {
            const spot = likelySpot(board);
            passes = spot === PASS ? passes + 1 : 0;
            if (first && spot !== PASS && first[spot] === 0) {
                first[spot] = board.turn;
            }
            playSpot(board, spot);
        }
    }

    // The color that has a spot at the end of a game, or EMPTY.
    function ownerOf({ color }, spot) {
        if (color[spot] !== EMPTY) {
            return color[spot];
        }
        let owner = EMPTY;
        for (const side of SIDES) {
            const near = color[spot + side];
            if (near !== BORDER) {
                if (near === EMPTY || (owner !== EMPTY && owner !== near)) {
                    return EMPTY;
                }
                owner = near;
            }
        }
        return owner;
    }

    // ----- Judging a position -----

    const JUDGE_GAMES = 200;
    // How sure to be that a point can't change hands.
    const SURE = 0.93;

    // Plays the position out many times. For each cell, returns how often seat 1
    // ends up with it, from 0 to 1.
    function guessOwners(state, turn, games) {
        shapeTable ??= makeShapeTable();
        const start = fromState(state, turn);
        const owned = Array(POINTS).fill(0);
        for (let game = 0; game < games; game++) {
            const board = copyBoard(start);
            finish(board);
            for (let cell = 0; cell < POINTS; cell++) {
                const owner = ownerOf(board, toSpot(cell));
                owned[cell] += owner === EMPTY ? 0.5 : owner - 1;
            }
        }
        return owned.map((total) => total / games);
    }

    // Judges with each side playing first, as that can decide what lives.
    function judge(state) {
        const [a, b] = [0, 1].map((turn) => guessOwners(state, turn, JUDGE_GAMES));
        const isSettled = (cell) => Math.min(a[cell], b[cell]) > SURE
            || Math.max(a[cell], b[cell]) < 1 - SURE;
        return { isSettled, dead: findDead(state, a.map((share, cell) => (share + b[cell]) / 2)) };
    }

    // Groups whose points mostly end up with the other side.
    function findDead({ cells }, owned) {
        const seen = new Set();
        const dead = [];
        cells.forEach((seat, cell) => {
            if (seat === null || seen.has(cell)) {
                return;
            }
            const { group } = Rules.groupAt(cells, cell);
            group.forEach((stone) => seen.add(stone));
            const share = group.reduce((sum, stone) => sum + owned[stone], 0) / group.length;
            if ((seat === 1 ? 1 - share : share) > 0.5) {
                dead.push(...group);
            }
        });
        return dead.sort((x, y) => x - y);
    }

    // ----- Computer player -----

    const THINK_MS = 850;
    const SLICE_MS = 25;
    // The easy computer looks at few games, and often moves without looking.
    const EASY_GAMES = 60;
    const EASY_MISTAKES = 0.3;

    // How many games go through a move before the answers to it are compared.
    const EXPAND_AFTER = 6;
    // How long to trust a move having been good later in a game.
    const LATER_WEIGHT = 3000;
    // How much the size of a win counts, next to winning at all.
    const MARGIN_WEIGHT = 0.1;

    // When to answer a pass with a pass.
    const LEAST_MOVES = 30;
    const MOST_NEUTRAL = 6;

    const nextTask = () => new Promise((resolve) => {
        setTimeout(resolve);
    });
    const pickOne = (list) => list[randomBelow(list.length)];

    // The moves from one position, with how many games were played through each
    // and won. later counts games where the same side played there at any time.
    // They begin with some made up games, better for moves that look sensible.
    function makeNode(board, spots) {
        const count = spots.length;
        const node = {
            spots,
            tried: new Uint32Array(count),
            games: new Float64Array(count).fill(10),
            wins: new Float64Array(count).fill(5),
            laterGames: new Float64Array(count),
            laterWins: new Float64Array(count),
            nodes: Array(count).fill(null),
        };
        const urgent = board.last === PASS ? PASS : urgentSpot(board);
        spots.forEach((spot, i) => {
            const [good, bad] = firstOpinion(board, spot, urgent);
            node.games[i] += good + bad;
            node.wins[i] += good;
        });
        return node;
    }

    // Made up wins and losses for a move that hasn't been tried.
    function firstOpinion(board, spot, urgent) {
        if (spot === PASS) {
            return [0, 10];
        }
        const { turn, last, color } = board;
        let good = 0;
        let bad = 0;
        if (spot === urgent) {
            good += 25;
        }
        for (const side of SIDES) {
            if (color[spot + side] === 3 - turn && inAtari(board, board.head[spot + side])) {
                good += 10;
                break;
            }
        }
        if (hasShape(board, spot)) {
            good += 10;
        }
        if (isSelfAtari(board, spot, turn)) {
            bad += 15;
        }
        if (last !== PASS) {
            const distance = Math.abs(Math.floor(spot / WIDTH) - Math.floor(last / WIDTH))
                + Math.abs((spot % WIDTH) - (last % WIDTH));
            good += [0, 20, 15, 6][distance] ?? 0;
        }
        const row = Math.floor(spot / WIDTH);
        const col = spot % WIDTH;
        const line = Math.min(row, col, WIDTH - row, WIDTH - col);
        if (line <= 2 && AROUND.every((side) => color[spot + side] === EMPTY
            || color[spot + side] === BORDER)) {
            bad += line === 1 ? 20 : 8;
        } else if (line >= 3) {
            good += 5;
        }
        return [good, bad];
    }

    function sensibleSpots(board) {
        const spots = [];
        for (let i = 0; i < board.emptyCount; i++) {
            const spot = board.empty[i];
            if (!isEye(board, spot, board.turn) && isLegal(board, spot, board.turn)) {
                spots.push(spot);
            }
        }
        return spots.length ? spots : [PASS];
    }

    function bestIndex({ games, wins, laterGames, laterWins }) {
        let best = 0;
        let bestRate = -1;
        for (let i = 0; i < games.length; i++) {
            let rate = wins[i] / games[i];
            if (laterGames[i] > 0) {
                const trust = laterGames[i]
                    / (laterGames[i] + games[i] + (games[i] * laterGames[i]) / LATER_WEIGHT);
                rate += trust * (laterWins[i] / laterGames[i] - rate);
            }
            if (rate > bestRate) {
                bestRate = rate;
                best = i;
            }
        }
        return best;
    }

    // Plays one game, starting with the moves that have done best so far, and
    // remembers how it went. white is the color that gets the komi.
    function playOne(root, start, white) {
        const board = copyBoard(start);
        const first = new Uint8Array(SPOTS);
        const path = [];
        let node = root;
        let passes = 0;
        while (node && passes < 2) {
            const i = bestIndex(node);
            const spot = node.spots[i];
            path.push({ node, i, color: board.turn });
            if (spot !== PASS && first[spot] === 0) {
                first[spot] = board.turn;
            }
            passes = spot === PASS ? passes + 1 : 0;
            playSpot(board, spot);
            if (!node.nodes[i] && node.tried[i] >= EXPAND_AFTER) {
                node.nodes[i] = makeNode(board, sensibleSpots(board));
            }
            node = node.nodes[i];
        }
        finish(board, first);

        let margin = white === 2 ? KOMI : -KOMI;
        for (let cell = 0; cell < POINTS; cell++) {
            const owner = ownerOf(board, toSpot(cell));
            margin += owner === EMPTY ? 0 : owner * 2 - 3;
        }
        const good = (1 - MARGIN_WEIGHT) * (margin > 0 ? 1 : 0)
            + MARGIN_WEIGHT * (0.5 + margin / (2 * (POINTS + KOMI)));
        for (const { node: visited, i, color } of path) {
            const value = color === 2 ? good : 1 - good;
            visited.tried[i]++;
            visited.games[i]++;
            visited.wins[i] += value;
            visited.spots.forEach((spot, other) => {
                if (first[spot] === color) {
                    visited.laterGames[other]++;
                    visited.laterWins[other] += value;
                }
            });
        }
    }

    // Moves worth thinking about: not where everything is already decided.
    function openCells(state, seat, { isSettled, dead }) {
        const canPlay = (cell) => state.cells[cell] === null
            && !Rules.problemAt(state, seat, cell);
        // If the players didn't agree on what was dead, prove it by capturing.
        const enemies = state.resumes ? dead.filter((cell) => state.cells[cell] !== seat) : [];
        const around = new Set(enemies.flatMap((cell) => Rules.groupAt(state.cells, cell).edge));
        const proof = [...around].filter(canPlay);
        if (proof.length) {
            return proof;
        }
        const board = fromState(state, seat);
        return state.cells.flatMap((_, cell) => (canPlay(cell) && !isSettled(cell)
            && !isEye(board, toSpot(cell), seat + 1) ? [cell] : []));
    }

    // Once the other player passes, it is enough to be ahead. The board has to be
    // mostly divided up first, or a lead means little.
    function shouldPass(state, seat, { dead }) {
        if (state.last !== 'pass' || state.moves < LEAST_MOVES) {
            return false;
        }
        const { totals, owners } = Rules.score(state, dead);
        return totals[seat] > totals[1 - seat] && !(state.resumes && dead.length)
            && owners.filter((owner) => owner === null).length <= MOST_NEUTRAL;
    }

    async function chooseMove(state, seat, level) {
        const deadline = performance.now() + THINK_MS;
        const opinion = judge(state);
        if (state.isScoring) {
            return answerOffer(state, seat, opinion.dead);
        }
        const cells = openCells(state, seat, opinion);
        if (!cells.length || shouldPass(state, seat, opinion)) {
            return 'pass';
        }
        const isEasy = level === 'easy';
        const board = fromState(state, seat);
        if (isEasy && Math.random() < EASY_MISTAKES) {
            return pickOne(cells);
        }
        const root = makeNode(board, cells.map(toSpot));
        const white = 2 - state.starter;
        if (isEasy) {
            for (let game = 0; game < EASY_GAMES; game++) {
                playOne(root, board, white);
            }
        } else {
            while (performance.now() < deadline) {
                // Lets the page do other things now and then.
                await nextTask();
                const sliceEnd = Math.min(deadline, performance.now() + SLICE_MS);
                while (performance.now() < sliceEnd) {
                    playOne(root, board, white);
                }
            }
        }
        return cells[root.tried.indexOf(Math.max(...root.tried))];
    }

    // Agrees with the same view of the board. Otherwise it says what it thinks
    // once, and after that only accepts what costs it nothing.
    function answerOffer(state, seat, dead) {
        if (!state.offers) {
            return { dead };
        }
        const points = (list) => Rules.score(state, list).totals[seat];
        const isSame = String(state.dead) === String(dead);
        const isFine = state.offers > 1 && points(state.dead) >= points(dead);
        if (isSame || isFine) {
            return { dead: state.dead };
        }
        return state.offers > 1 && Rules.canResume(state) ? 'resume' : { dead };
    }

    // ----- Drawing -----

    const PROBLEMS = {
        taken: '',
        suicide: 'That stone would have no liberties.',
        repeat: 'That would repeat an earlier position.',
    };
    const HINT = hintEl.textContent;
    const SCORING_HINT = 'Tap stones that cannot avoid capture. You both have to agree.';

    // The stones marked dead here, which the other player only sees once offered.
    let marks = new Set();
    let marksFor = '';
    // Why the last tap did nothing.
    let problem = '';
    let problemFor = '';
    let shown = null;

    const sideName = (view, seat) => (seat === view.starter ? 'Black' : 'White');
    const stateKey = ({ moves, offers, history }) => `${moves} ${offers} ${history.at(-1)}`;

    const pointEls = Array.from({ length: POINTS }, (_, cell) => {
        const point = document.createElement('button');
        point.type = 'button';
        point.className = 'point';
        point.addEventListener('click', () => tap(cell));
        pointsEl.append(point);
        return point;
    });

    // Starts from the other player's offer, or a guess to save some tapping.
    function updateMarks({ view, me }) {
        const isMine = view.turn === me;
        const key = `${stateKey(view)} ${view.isScoring} ${isMine}`;
        if (key === marksFor) {
            return;
        }
        marksFor = key;
        const isGuess = view.isScoring && isMine && !view.offers;
        marks = new Set(isGuess ? judge(view).dead : view.dead);
    }

    function draw(info) {
        shown = info;
        const { view, result, canPlay, me } = info;
        updateMarks(info);
        if (problemFor !== stateKey(view)) {
            problem = '';
        }
        const isMarking = view.isScoring && !result && canPlay;
        const owners = isMarking || (view.isScoring && view.offers) ? Rules.score(view, marks).owners : null;
        const side = canPlay && !view.isScoring ? sideName(view, me).toLowerCase() : '';
        pointsEl.dataset.next = side;
        pointEls.forEach((point, cell) => {
            const seat = view.cells[cell];
            const stone = seat === null ? '' : sideName(view, seat);
            const isDead = marks.has(cell);
            const owner = owners && (seat === null || isDead) && owners[cell] !== null
                ? sideName(view, owners[cell]) : '';
            point.dataset.stone = stone.toLowerCase();
            point.dataset.owner = owner.toLowerCase();
            point.classList.toggle('dead', isDead);
            point.classList.toggle('last', view.last === cell && !view.isScoring);
            point.classList.toggle('open', isMarking ? seat !== null : Boolean(side) && !stone);
            point.setAttribute('aria-label', [
                `Row ${Math.floor(cell / SIZE) + 1}, column ${(cell % SIZE) + 1}`,
                stone || 'empty', isDead && 'dead', owner && `${owner}'s point`,
            ].filter(Boolean).join(', '));
        });

        passEl.hidden = view.isScoring || Boolean(result);
        passEl.disabled = !canPlay;
        agreeEl.hidden = !view.isScoring || Boolean(result);
        agreeEl.disabled = !canPlay;
        agreeEl.textContent = view.offers && sameAsOffer(view) ? 'Agree' : 'Done';
        resumeEl.hidden = agreeEl.hidden || !Rules.canResume(view);
        resumeEl.disabled = !canPlay;
        hintEl.textContent = isMarking ? `${SCORING_HINT} ${describeScore(view)}` : HINT;
    }

    function describeScore(view) {
        const { totals } = Rules.score(view, marks);
        return `Black ${totals[view.starter]}, White ${totals[1 - view.starter]}.`;
    }

    const markList = () => [...marks].sort((a, b) => a - b);
    const sameAsOffer = (view) => String(markList()) === String(view.dead);

    function note({ view, result, canPlay }) {
        if (result) {
            return '';
        }
        if (view.isScoring) {
            return canPlay ? 'Mark dead stones.' : 'Agreeing on dead stones.';
        }
        return problem || (view.last === 'pass' ? `${sideName(view, 1 - view.turn)} passed.` : '');
    }

    // ----- Input -----

    function tap(cell) {
        const { view, result, canPlay, me } = shown;
        if (!canPlay || result) {
            return;
        }
        if (!view.isScoring) {
            const found = Rules.problemAt(view, me, cell);
            if (found) {
                problem = PROBLEMS[found];
                problemFor = stateKey(view);
                versus.redraw();
            } else {
                versus.play(cell);
            }
        } else if (view.cells[cell] !== null) {
            const isDead = marks.has(cell);
            Rules.groupAt(view.cells, cell).group.forEach((stone) => {
                marks[isDead ? 'delete' : 'add'](stone);
            });
            versus.redraw();
        }
    }

    passEl.addEventListener('click', () => versus.play('pass'));
    agreeEl.addEventListener('click', () => versus.play({ dead: markList() }));
    resumeEl.addEventListener('click', () => versus.play('resume'));

    pointsEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const cell = pointEls.indexOf(document.activeElement);
        if (!step || cell < 0) {
            return;
        }
        event.preventDefault();
        const row = Math.floor(cell / SIZE) + step[0];
        const col = (cell % SIZE) + step[1];
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
            pointEls[row * SIZE + col].focus();
        }
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;
    const isCount = (value) => Number.isInteger(value) && value >= 0;

    function isValidState(state) {
        const { cells, history, captures, dead, last, next } = state;
        const isCell = (value) => isCount(value) && value < POINTS;
        return cells.length === POINTS && cells.every((seat) => seat === null || isSeat(seat))
            && isSeat(state.starter) && isSeat(state.turn)
            && (last === null || last === 'pass' || isCell(last))
            && [state.moves, state.offers, state.resumes, ...captures].every(isCount)
            && captures.length === 2
            && history.length > 0 && history.every((text) => typeof text === 'string')
            && dead.every((cell) => isCell(cell) && cells[cell] !== null)
            && typeof state.isScoring === 'boolean' && typeof state.isDone === 'boolean'
            && (state.isScoring ? isSeat(next) : next === null && !state.isDone);
    }

    function hear({ view: { captures } }, { view, viewer, mode }) {
        const taker = view.captures.findIndex((count, seat) => count > captures[seat]);
        if (view.isScoring || view.last === 'pass') {
            Sound.pass();
        } else if (taker >= 0) {
            (mode !== 'local' && taker !== viewer ? Sound.lost : Sound.capture)();
        } else {
            Sound.place();
        }
    }

    const versus = Versus.createGame({
        name: 'go',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName,
        note,
        isLong: ({ view }) => view.moves > 0,
    });
})();
