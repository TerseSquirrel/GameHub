(() => {
    'use strict';

    const NAME = 'tic-tac-toe';
    const Rules = globalThis.TicTacToeRules;
    const SIZE = 3;
    const MODES = ['easy', 'hard', 'local', 'online'];
    // Against the computer, the player has seat 0.
    const COMPUTER = 1;
    const COMPUTER_DELAY_MS = 450;
    // How often the easy computer moves without thinking.
    const EASY_MISTAKES = 0.6;

    const MARKS = {
        X: '<svg class="mark x" viewBox="0 0 100 100" aria-hidden="true"><path d="M26 26 74 74M74 26 26 74"/></svg>',
        O: '<svg class="mark o" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="27"/></svg>',
    };

    const squaresEl = document.getElementById('squares');
    const modeEl = document.getElementById('mode');
    const turnEl = document.getElementById('turn');
    const newGameEl = document.getElementById('new-game');
    const leaveEl = document.getElementById('leave');

    let mode = 'easy';
    // The game on this device. An online one belongs to its room.
    let local = newLocal();
    let online = { connected: false, game: null };
    let computerTimer = 0;

    const isComputer = () => mode === 'easy' || mode === 'hard';

    // ----- Playing on this device -----

    function newLocal() {
        return { state: Rules.start(0), wins: [0, 0], draws: 0 };
    }

    function playLocal(seat, cell) {
        const next = Rules.play(local.state, seat, cell);
        if (!next) {
            return;
        }
        local.state = next;
        const result = Rules.result(next);
        if (result && result.winner === null) {
            local.draws++;
        } else if (result) {
            local.wins[result.winner]++;
        }
        refresh();
    }

    function refresh() {
        save();
        draw();
        startComputer();
    }

    // ----- Computer player -----

    function startComputer() {
        clearTimeout(computerTimer);
        if (isComputer() && local.state.turn === COMPUTER && !Rules.result(local.state)) {
            computerTimer = setTimeout(() => {
                playLocal(COMPUTER, chooseMove(local.state));
            }, COMPUTER_DELAY_MS);
        }
    }

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    function openCells({ cells }) {
        return cells.flatMap((seat, cell) => (seat === null ? [cell] : []));
    }

    function chooseMove(state) {
        const open = openCells(state);
        if (mode === 'easy' && Math.random() < EASY_MISTAKES) {
            return pickOne(open);
        }
        const scores = open.map((cell) => -rate(Rules.play(state, state.turn, cell)));
        const best = Math.max(...scores);
        return pickOne(open.filter((cell, i) => scores[i] === best));
    }

    // Different moves often lead to the same squares, so each is only rated once.
    const ratings = new Map();

    // How good a state is for whoever moves next, looking all the way to the
    // end. Quick wins score higher than slow ones.
    function rate(state) {
        const key = `${state.turn} ${state.cells}`;
        if (!ratings.has(key)) {
            const open = openCells(state);
            const result = Rules.result(state);
            ratings.set(key, !result
                ? Math.max(...open.map((cell) => -rate(Rules.play(state, state.turn, cell))))
                : result.winner === null ? 0 : -(open.length + 1));
        }
        return ratings.get(key);
    }

    // ----- Playing online -----

    const session = Online.createSession({
        game: NAME,
        lobbyEl: document.getElementById('lobby'),
        onChange(state) {
            online = state;
            if (mode === 'online') {
                draw();
            }
        },
    });

    // ----- Drawing -----

    const squareEls = Array.from({ length: SIZE * SIZE }, (_, cell) => {
        const square = document.createElement('button');
        square.type = 'button';
        square.className = 'square';
        square.addEventListener('click', () => press(cell));
        squaresEl.append(square);
        return square;
    });

    // The game being shown, however it is being played. me is the seat that can
    // move on this device, and names are in seat order.
    function currentGame() {
        if (mode !== 'online') {
            return {
                ...local,
                result: Rules.result(local.state),
                me: isComputer() ? 1 - COMPUTER : local.state.turn,
                names: isComputer() ? ['You', 'Computer'] : ['Player 1', 'Player 2'],
            };
        }
        const { game } = online;
        if (!game) {
            return { ...newLocal(), result: null, me: null, names: ['You', 'Friend'] };
        }
        return {
            state: game.view,
            result: game.result,
            wins: game.wins,
            draws: game.draws,
            me: game.seat,
            names: game.seat === 0 ? ['You', 'Friend'] : ['Friend', 'You'],
        };
    }

    const markOf = (state, seat) => (seat === state.starter ? 'X' : 'O');

    function draw() {
        const game = currentGame();
        const { state, result, me } = game;
        const canPlay = !result && state.turn === me && (mode !== 'online' || online.connected);

        squareEls.forEach((square, cell) => {
            const seat = state.cells[cell];
            const mark = seat === null ? '' : markOf(state, seat);
            if (square.dataset.mark !== mark) {
                square.dataset.mark = mark;
                square.innerHTML = MARKS[mark] || '';
            }
            square.classList.toggle('open', canPlay && !mark);
            square.classList.toggle('line', Boolean(result?.line.includes(cell)));
            const place = `Row ${Math.floor(cell / SIZE) + 1}, column ${(cell % SIZE) + 1}`;
            square.setAttribute('aria-label', `${place}, ${mark || 'empty'}`);
        });

        // This player's score is always on the left.
        const left = game.names[1] === 'You' ? 1 : 0;
        [left, 1 - left].forEach((seat, i) => {
            document.getElementById(`name${i}`).textContent = game.names[seat];
            document.getElementById(`wins${i}`).textContent = game.wins[seat];
        });
        document.getElementById('draws').textContent = game.draws;

        turnEl.textContent = mode === 'online' ? describeOnline(game) : describe(game);
        drawButtons(result);
    }

    function describe({ state, result, names }) {
        if (result) {
            const name = names[result.winner];
            return result.winner === null ? 'A draw!' : name === 'You' ? 'You win!' : `${name} wins!`;
        }
        const name = names[state.turn];
        return `${name === 'You' ? 'Your' : `${name}'s`} turn (${markOf(state, state.turn)})`;
    }

    function describeOnline(game) {
        if (!online.game) {
            return '';
        }
        if (!online.connected) {
            return 'Reconnecting...';
        }
        const friend = 1 - game.me;
        const text = describe(game);
        if (!online.game.here[friend]) {
            return game.result ? `${text} Your friend is away.` : 'Your friend is away. Waiting...';
        }
        return online.game.rematch[friend] ? `${text} Your friend wants a rematch.` : text;
    }

    function drawButtons(result) {
        const isOnline = mode === 'online';
        const asked = isOnline && Boolean(online.game?.rematch[online.game.seat]);
        newGameEl.hidden = isOnline && !(online.game && result);
        newGameEl.disabled = isOnline && (asked || !online.connected);
        newGameEl.textContent = !isOnline ? 'New Game' : asked ? 'Waiting...' : 'Rematch';
        leaveEl.hidden = !(isOnline && online.game);
        modeEl.value = mode;
    }

    // ----- Input -----

    function press(cell) {
        const { state, result, me } = currentGame();
        if (result || state.turn !== me) {
            return;
        }
        if (mode === 'online') {
            session.play(cell);
        } else {
            playLocal(me, cell);
        }
    }

    function setMode(next) {
        const wasOnline = mode === 'online';
        mode = next;
        if (mode === 'online') {
            session.open();
        } else if (wasOnline) {
            session.close();
        }
    }

    modeEl.addEventListener('change', () => {
        setMode(modeEl.value);
        if (mode !== 'online') {
            local = newLocal();
        }
        refresh();
    });
    newGameEl.addEventListener('click', () => {
        if (mode === 'online') {
            session.rematch();
            return;
        }
        // Take turns at starting.
        local.state = Rules.start(1 - local.state.starter);
        refresh();
    });
    leaveEl.addEventListener('click', session.leave);

    squaresEl.addEventListener('keydown', (event) => {
        const step = {
            ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
        }[event.key];
        const cell = squareEls.indexOf(document.activeElement);
        if (!step || cell < 0) {
            return;
        }
        event.preventDefault();
        const row = Math.floor(cell / SIZE) + step[0];
        const col = (cell % SIZE) + step[1];
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
            squareEls[row * SIZE + col].focus();
        }
    });

    // Following an invitation while the page is already open.
    window.addEventListener('hashchange', () => {
        if (Online.linkedCode()) {
            setMode('online');
            refresh();
        }
    });

    // ----- Saving -----

    function save() {
        GameHub.save(NAME, { mode, local });
    }

    const isSeat = (value) => value === 0 || value === 1;
    const isCount = (value) => Number.isInteger(value) && value >= 0;

    function isValid(game) {
        const state = game?.state;
        return Array.isArray(state?.cells) && state.cells.length === SIZE * SIZE
            && state.cells.every((seat) => seat === null || isSeat(seat))
            && isSeat(state.starter) && isSeat(state.turn)
            && Array.isArray(game.wins) && game.wins.length === 2 && game.wins.every(isCount)
            && isCount(game.draws);
    }

    const saved = GameHub.load(NAME);
    if (isValid(saved.local)) {
        local = saved.local;
    }
    // An invitation goes straight to its game.
    setMode(Online.linkedCode() ? 'online' : MODES.includes(saved.mode) ? saved.mode : 'easy');
    refresh();
})();
