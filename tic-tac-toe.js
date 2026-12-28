(() => {
    'use strict';

    const Rules = globalThis.TicTacToeRules;
    const SIZE = 3;
    // How often the easy computer moves without thinking.
    const EASY_MISTAKES = 0.6;

    const MARKS = {
        X: '<svg class="mark x" viewBox="0 0 100 100" aria-hidden="true"><path d="M26 26 74 74M74 26 26 74"/></svg>',
        O: '<svg class="mark o" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="27"/></svg>',
    };

    const squaresEl = document.getElementById('squares');

    // ----- Computer player -----

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    function openCells({ cells }) {
        return cells.flatMap((seat, cell) => (seat === null ? [cell] : []));
    }

    function chooseMove(state, seat, level) {
        const open = openCells(state);
        if (level === 'easy' && Math.random() < EASY_MISTAKES) {
            return pickOne(open);
        }
        const scores = open.map((cell) => -rate(Rules.play(state, seat, cell)));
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

    // ----- Drawing -----

    const squareEls = Array.from({ length: SIZE * SIZE }, (_, cell) => {
        const square = document.createElement('button');
        square.type = 'button';
        square.className = 'square';
        square.addEventListener('click', () => versus.play(cell));
        squaresEl.append(square);
        return square;
    });

    const markOf = (state, seat) => (seat === state.starter ? 'X' : 'O');

    function draw({ view, result, canPlay }) {
        squareEls.forEach((square, cell) => {
            const seat = view.cells[cell];
            const mark = seat === null ? '' : markOf(view, seat);
            if (square.dataset.mark !== mark) {
                square.dataset.mark = mark;
                square.innerHTML = MARKS[mark] || '';
            }
            square.classList.toggle('open', canPlay && !mark);
            square.classList.toggle('line', Boolean(result?.line?.includes(cell)));
            const place = `Row ${Math.floor(cell / SIZE) + 1}, column ${(cell % SIZE) + 1}`;
            square.setAttribute('aria-label', `${place}, ${mark || 'empty'}`);
        });
    }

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

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;

    function isValidState({ cells, starter, turn }) {
        return cells.length === SIZE * SIZE && isSeat(starter) && isSeat(turn)
            && cells.every((seat) => seat === null || isSeat(seat));
    }

    const hear = () => Sound.place();

    const versus = Versus.createGame({
        name: 'tic-tac-toe',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName: markOf,
    });
})();
