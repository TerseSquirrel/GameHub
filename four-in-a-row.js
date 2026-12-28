(() => {
    'use strict';

    const Rules = globalThis.FourInARowRules;
    const { COLS, ROWS, LINES } = Rules;

    const columnsEl = document.getElementById('columns');

    // ----- Computer player -----

    // How often the easy computer moves without thinking, and how many moves it
    // looks ahead when it does think.
    const EASY_MISTAKES = 0.3;
    const EASY_DEPTH = 2;
    const THINK_MS = 600;
    // How many positions are looked at between checks of the time.
    const CHECK_EVERY = 2048;

    const WIN = 10000;
    // What a line is worth with this many discs in it, if they are all one color.
    const LINE_WORTH = [0, 1, 5, 20];
    // The middle columns are part of more lines, so trying them first is faster.
    const COLUMN_ORDER = [3, 2, 4, 1, 5, 0, 6];
    const LINES_AT = Array.from({ length: COLS * ROWS },
        (_, cell) => LINES.flatMap((line, i) => (line.includes(cell) ? [i] : [])));

    // Ratings already worked out, found by a key made from random numbers.
    const MEMORY = 1 << 18;
    const EXACT = 1;
    const AT_LEAST = 2;
    const AT_MOST = 3;
    const randomKeys = () => Int32Array.from({ length: 2 * COLS * ROWS },
        () => Math.random() * 2 ** 32);
    const KEYS = [randomKeys(), randomKeys()];

    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
    const nextTask = () => new Promise((resolve) => {
        setTimeout(resolve);
    });

    // Tries every move and answer to a depth, on a board it changes and restores.
    // Stops by throwing OUT_OF_TIME once deadline has passed.
    const OUT_OF_TIME = Symbol('out of time');

    function createSearch({ cells }, deadline) {
        const heights = Array(COLS).fill(0);
        const counts = [new Uint8Array(LINES.length), new Uint8Array(LINES.length)];
        const checks = new Int32Array(MEMORY);
        const ratings = new Int16Array(MEMORY);
        // The depth, kind of rating and best column, packed together.
        const details = new Int16Array(MEMORY);
        let discs = 0;
        // How much better the lines of seat 0 are than those of seat 1.
        let balance = 0;
        let key = 0;
        let check = 0;
        let looked = 0;

        for (let row = ROWS - 1; row >= 0; row--) {
            for (let col = 0; col < COLS; col++) {
                if (cells[row * COLS + col] !== null) {
                    drop(col, cells[row * COLS + col]);
                }
            }
        }

        const cellAt = (col, height) => (ROWS - 1 - height) * COLS + col;

        function lineWorth(line) {
            const mine = counts[0][line];
            const theirs = counts[1][line];
            return theirs === 0 ? LINE_WORTH[mine] : mine === 0 ? -LINE_WORTH[theirs] : 0;
        }

        function drop(col, seat) {
            const cell = (ROWS - 1 - heights[col]) * COLS + col;
            heights[col]++;
            discs++;
            key ^= KEYS[0][cell * 2 + seat];
            check ^= KEYS[1][cell * 2 + seat];
            for (const line of LINES_AT[cell]) {
                balance -= lineWorth(line);
                counts[seat][line]++;
                balance += lineWorth(line);
            }
        }

        function lift(col, seat) {
            heights[col]--;
            discs--;
            const cell = cellAt(col, heights[col]);
            key ^= KEYS[0][cell * 2 + seat];
            check ^= KEYS[1][cell * 2 + seat];
            for (const line of LINES_AT[cell]) {
                balance -= lineWorth(line);
                counts[seat][line]--;
                balance += lineWorth(line);
            }
        }

        const wins = (col, seat) => heights[col] < ROWS
            && LINES_AT[cellAt(col, heights[col])].some((line) => counts[seat][line] === 3);

        // How good the board is for seat, which moves next. Quick wins score
        // higher than slow ones.
        function rate(seat, depth, low, high) {
            if (++looked % CHECK_EVERY === 0 && performance.now() > deadline) {
                throw OUT_OF_TIME;
            }
            if (discs === COLS * ROWS) {
                return 0;
            }
            for (let col = 0; col < COLS; col++) {
                if (wins(col, seat)) {
                    return WIN - discs - 1;
                }
            }
            if (depth <= 0) {
                return seat === 0 ? balance : -balance;
            }
            const slot = key & (MEMORY - 1);
            let first = -1;
            if (checks[slot] === check && details[slot]) {
                const kind = details[slot] & 3;
                const rating = ratings[slot];
                if (details[slot] >> 5 >= depth && (kind === EXACT
                    || (kind === AT_LEAST && rating >= high)
                    || (kind === AT_MOST && rating <= low))) {
                    return rating;
                }
                first = (details[slot] >> 2) & 7;
            }
            let best = -Infinity;
            let bestCol = 0;
            let from = low;
            for (let i = -1; i < COLS && from < high; i++) {
                const col = i < 0 ? first : COLUMN_ORDER[i];
                if (col < 0 || (i >= 0 && col === first) || heights[col] === ROWS) {
                    continue;
                }
                const rating = rateDrop(col, seat, depth, from, high);
                if (rating > best) {
                    best = rating;
                    bestCol = col;
                    from = Math.max(from, best);
                }
            }
            const kind = best >= high ? AT_LEAST : best <= low ? AT_MOST : EXACT;
            checks[slot] = check;
            ratings[slot] = best;
            details[slot] = (depth << 5) | (bestCol << 2) | kind;
            return best;
        }

        function rateDrop(col, seat, depth, low, high) {
            if (wins(col, seat)) {
                return WIN - discs - 1;
            }
            drop(col, seat);
            const rating = -rate(1 - seat, depth - 1, -high, -low);
            lift(col, seat);
            return rating;
        }

        return {
            rateDrop,
            isOpen: (col) => heights[col] < ROWS,
            left: () => COLS * ROWS - discs,
        };
    }

    // Looks one move further ahead each time until time runs out. Lets the page
    // do other things between moves.
    async function chooseMove(state, seat, level) {
        const isEasy = level === 'easy';
        const deadline = performance.now() + THINK_MS;
        const search = createSearch(state, deadline);
        let cols = COLUMN_ORDER.filter(search.isOpen);
        if (isEasy && Math.random() < EASY_MISTAKES) {
            return pickOne(cols);
        }
        const deepest = isEasy ? EASY_DEPTH : search.left();
        let choice = cols[0];
        try {
            for (let depth = 1; depth <= deepest; depth++) {
                let best = -Infinity;
                const rated = [];
                for (const col of cols) {
                    // Only a better move matters, so the rest can be cut short.
                    const rating = search.rateDrop(col, seat, depth, best, Infinity);
                    rated.push({ col, rating });
                    best = Math.max(best, rating);
                    if (!isEasy) {
                        await nextTask();
                    }
                }
                rated.sort((a, b) => b.rating - a.rating);
                cols = rated.map(({ col }) => col);
                [choice] = cols;
                // Nothing further ahead can change a certain win or loss.
                if (Math.abs(best) > WIN / 2) {
                    break;
                }
            }
        } catch (error) {
            if (error !== OUT_OF_TIME) {
                throw error;
            }
        }
        return choice;
    }

    // ----- Drawing -----

    // Each column is one button, with its cells inside from the top down.
    const columnEls = Array.from({ length: COLS }, (_, col) => {
        const column = document.createElement('button');
        column.type = 'button';
        column.className = 'column';
        for (let row = 0; row < ROWS; row++) {
            const cell = document.createElement('span');
            cell.className = 'cell';
            cell.style.setProperty('--row', row);
            column.append(cell);
        }
        column.addEventListener('click', () => versus.play(col));
        columnsEl.append(column);
        return column;
    });
    const cellEls = Array.from({ length: COLS * ROWS },
        (_, cell) => columnEls[cell % COLS].children[Math.floor(cell / COLS)]);

    const sideName = (view, seat) => (seat === view.starter ? 'Red' : 'Blue');

    function draw({ view, result, canPlay, me }) {
        columnsEl.classList.toggle('over', Boolean(result?.line?.length));
        cellEls.forEach((cellEl, cell) => {
            const seat = view.cells[cell];
            const side = seat === null ? '' : sideName(view, seat).toLowerCase();
            if ((cellEl.dataset.side || '') !== side) {
                cellEl.dataset.side = side;
                cellEl.innerHTML = side ? `<span class="disc ${side}"></span>` : '';
            }
            cellEl.classList.toggle('last', cell === view.last);
            cellEl.classList.toggle('line', Boolean(result?.line?.includes(cell)));
        });
        columnsEl.dataset.next = canPlay ? sideName(view, me).toLowerCase() : '';
        columnEls.forEach((column, col) => {
            const landing = Rules.landing(view, col);
            column.classList.toggle('open', canPlay && landing >= 0);
            [...column.children].forEach((cellEl, row) => {
                cellEl.classList.toggle('landing', canPlay && row * COLS + col === landing);
            });
            column.setAttribute('aria-label', describeColumn(view, col));
        });
    }

    function describeColumn(view, col) {
        const discs = [];
        for (let cell = (ROWS - 1) * COLS + col; cell >= 0 && view.cells[cell] !== null; cell -= COLS) {
            discs.push(sideName(view, view.cells[cell]));
        }
        const contents = !discs.length ? 'empty' : `from the bottom: ${discs.join(', ')}`;
        return `Column ${col + 1}${discs.length === ROWS ? ', full' : ''}, ${contents}`;
    }

    columnsEl.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        const col = columnEls.indexOf(document.activeElement);
        if (step && col >= 0) {
            event.preventDefault();
            columnEls[col + step]?.focus();
        }
    });

    // ----- Starting -----

    const isSeat = (value) => value === 0 || value === 1;

    function isValidState({ cells, starter, turn, last }) {
        const count = (seat) => cells.filter((value) => value === seat).length;
        const isOnSomething = (seat, cell) => seat === null || cell + COLS >= cells.length
            || cells[cell + COLS] !== null;
        return cells.length === COLS * ROWS && isSeat(starter) && isSeat(turn)
            && cells.every((seat) => seat === null || isSeat(seat))
            && cells.every(isOnSomething)
            && count(starter) - count(1 - starter) === (turn === starter ? 0 : 1)
            && (last === null || isSeat(cells[last]));
    }

    const hear = () => Sound.place();

    const versus = Versus.createGame({
        name: 'four-in-a-row',
        hear,
        rules: Rules,
        draw,
        chooseMove,
        isValidState,
        sideName,
        isLong: ({ view }) => view.last !== null,
    });
})();
