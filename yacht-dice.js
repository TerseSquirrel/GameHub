(() => {
    'use strict';

    const Rules = globalThis.YachtDiceRules;
    const {
        BOXES, UPPER, DICE, ROLLS, BONUS, BONUS_AT, totals,
    } = Rules;

    // Computers hurry when there are many to wait for.
    const DELAY_MS = 700;
    const BUSY_DELAY_MS = 350;
    const BUSY_PLAYERS = 4;
    // Shows the other column's player as whoever is playing now.
    const FOLLOW = 'follow';

    const RULES = [
        `Each turn, roll five dice up to ${ROLLS} times, keeping any you like. Then fill one open box, even if it scores 0.`,
        'Ones to Sixes: the total of that number.',
        `Bonus: ${BONUS}, for ${BONUS_AT} or more in those six boxes.`,
        'Choice: the total of all the dice.',
        '4 Alike: the total of all the dice.',
        'Full House, three alike and two alike: the total of all the dice.',
        '4 in a Row: 15.',
        '5 in a Row: 30.',
        'Yacht, five alike: 50.',
        'The best total wins once every box is full.',
    ].join('\n');

    // Which of nine places on a die have a pip.
    const PIPS = {
        1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
    };

    const byId = (id) => document.getElementById(id);
    const boardEl = byId('board');
    const modeEl = byId('mode');
    const otherEl = byId('other');
    const rollEl = byId('roll');

    let info = null;
    // Which dice this player is keeping, and the turn that is for.
    let keep = Array(DICE).fill(false);
    let turnKey = '';
    // A box that would score nothing, pressed once.
    let doubted = null;
    // Set once a move is sent, until something comes back.
    let isSent = false;
    let shownRoll = '';

    // ----- Building the page -----

    function make(tag, className, parent) {
        const el = document.createElement(tag);
        el.className = className;
        parent.append(el);
        return el;
    }

    // A line of the sheet, with this player's score and another's.
    function makeRow(name, box = null) {
        const row = make('div', 'row', box === null || box >= UPPER ? lowerEl : upperEl);
        const main = make(box === null ? 'div' : 'button', 'row-main', row);
        make('span', 'row-name', main).textContent = name;
        const mine = make('span', 'mine', main);
        const other = make('span', 'other', row);
        if (box !== null) {
            main.type = 'button';
            main.addEventListener('click', () => pressBox(box));
        }
        return { row, main, mine, other };
    }

    const upperEl = make('div', 'half', byId('sheet'));
    const lowerEl = make('div', 'half', byId('sheet'));
    const rows = BOXES.map(({ name }, box) => makeRow(name, box));
    const bonusRow = makeRow('Bonus');
    upperEl.append(bonusRow.row);
    const totalRow = makeRow('Total');
    totalRow.row.classList.add('total');

    const dieEls = keep.map((_, i) => {
        const die = make('button', 'die', byId('dice'));
        die.type = 'button';
        for (let place = 0; place < 9; place++) {
            make('i', 'pip', die);
        }
        die.addEventListener('click', () => toggleKeep(i));
        return die;
    });

    // ----- Playing -----

    const isMyMove = () => Boolean(info?.canPlay) && !isSent;
    const canKeep = () => isMyMove() && info.view.rolls > 0 && info.view.rolls < ROLLS;

    function send(move) {
        isSent = true;
        doubted = null;
        party.play(move);
    }

    function toggleKeep(i) {
        if (canKeep()) {
            keep[i] = !keep[i];
            doubted = null;
            party.redraw();
        }
    }

    function roll() {
        if (isMyMove() && info.view.rolls < ROLLS && keep.includes(false)) {
            send({ keep, rolls: info.view.rolls });
        }
    }

    // Asks for a second press before giving up a box for nothing.
    function pressBox(box) {
        const { view, me } = info;
        if (!isMyMove() || !view.dice || view.sheets[me][box] !== null) {
            return;
        }
        if (BOXES[box].score(view.dice) > 0 || doubted === box) {
            send({ box });
        } else {
            doubted = box;
            party.redraw();
        }
    }

    rollEl.addEventListener('click', roll);
    byId('rules').addEventListener('click', () => GameHub.showPopup({
        title: 'Rules', message: RULES, buttons: [{ label: 'OK' }],
    }));
    otherEl.addEventListener('change', () => party.redraw());

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || event.repeat
            || GameHub.isPopupOpen() || event.target.closest('input, select')) {
            return;
        }
        const die = Number(event.key) - 1;
        if (die >= 0 && die < DICE) {
            toggleKeep(die);
        } else if (event.key.toLowerCase() === 'r') {
            roll();
        }
    });

    // ----- Drawing -----

    const setText = (el, text) => {
        if (el.textContent !== String(text)) {
            el.textContent = text;
        }
    };

    function draw(next) {
        info = next;
        isSent = false;
        const { view, me, viewer, names } = info;
        const key = `${me} ${view.turn} ${view.sheets.flat().filter((score) => score !== null).length}`;
        if (key !== turnKey || !view.dice) {
            turnKey = key;
            keep = Array(DICE).fill(false);
            doubted = null;
        }
        const other = chooseOther();
        boardEl.classList.toggle('alone', other === null);
        setText(byId('mine'), names[viewer]);
        drawSheet(viewer, other);
        drawDice();
    }

    // Returns whose scores to show beside this player's.
    function chooseOther() {
        const {
            view, viewer, names, result,
        } = info;
        const others = names.map((_, seat) => seat).filter((seat) => seat !== viewer);
        if (!others.length) {
            return null;
        }
        // Between turns it stays on whoever played last, and ends on a winner.
        const last = view.last?.seat;
        const winner = result?.winners.find((seat) => seat !== viewer);
        const playing = winner ?? (view.turn !== viewer ? view.turn
            : last !== undefined && last !== viewer ? last : others.at(-1));
        const options = [[FOLLOW, names[playing]], ...others.map((seat) => [seat, names[seat]])];
        const list = others.length > 1 ? options : options.slice(0, 1);
        if (otherEl.dataset.key !== JSON.stringify(list.slice(1))) {
            const chosen = otherEl.dataset.key ? otherEl.value : FOLLOW;
            otherEl.dataset.key = JSON.stringify(list.slice(1));
            otherEl.replaceChildren(...list.map(([value, name]) => new Option(name, value)));
            otherEl.value = list.some(([value]) => String(value) === chosen) ? chosen : FOLLOW;
        }
        setText(otherEl.options[0], others.length > 1 ? `\u25B6 ${names[playing]}` : names[playing]);
        otherEl.disabled = others.length === 1;
        return otherEl.value === FOLLOW ? playing : Number(otherEl.value);
    }

    function drawSheet(viewer, other) {
        const { view, canPlay } = info;
        const mine = view.sheets[viewer];
        const theirs = other === null ? null : view.sheets[other];
        BOXES.forEach(({ name, score }, box) => {
            const { main, mine: mineEl, other: otherCell } = rows[box];
            const isOpen = canPlay && view.dice !== null && mine[box] === null;
            const points = isOpen ? score(view.dice) : mine[box];
            const isDoubted = doubted === box;
            setText(mineEl, isDoubted ? '0?' : points ?? '');
            main.classList.toggle('open', isOpen);
            main.classList.toggle('zero', isOpen && points === 0);
            main.classList.toggle('doubted', isDoubted);
            main.classList.toggle('last', isLast(viewer, box));
            main.setAttribute('aria-disabled', !isOpen);
            main.setAttribute('aria-label', isOpen ? `${name}, would score ${points}`
                : `${name}, ${points ?? 'open'}`);
            setText(otherCell, theirs?.[box] ?? '');
            otherCell.classList.toggle('last', other !== null && isLast(other, box));
        });
        const ownTotals = totals(mine);
        const otherTotals = theirs && totals(theirs);
        const bonus = (sheet) => (sheet ? sheet.bonus || `${sheet.upper}/${BONUS_AT}` : '');
        setText(bonusRow.mine, bonus(ownTotals));
        setText(bonusRow.other, bonus(otherTotals));
        setText(totalRow.mine, ownTotals.total);
        setText(totalRow.other, otherTotals?.total ?? '');
    }

    const isLast = (seat, box) => info.view.last?.seat === seat && info.view.last.box === box;

    function drawDice() {
        const { view, canPlay, result } = info;
        const kept = canPlay ? keep : view.kept;
        const isNew = view.dice && shownRoll !== `${turnKey} ${view.rolls}`;
        shownRoll = `${turnKey} ${view.rolls}`;
        dieEls.forEach((die, i) => {
            const face = view.dice?.[i] ?? 0;
            const isKept = Boolean(face) && kept[i];
            [...die.children].forEach((pip, place) => {
                pip.classList.toggle('on', Boolean(PIPS[face]?.includes(place)));
            });
            die.classList.toggle('blank', !face);
            die.classList.toggle('kept', isKept);
            die.setAttribute('aria-pressed', isKept);
            die.setAttribute('aria-disabled', !canKeep());
            die.setAttribute('aria-label', face ? `Die ${i + 1}: ${face}${isKept ? ', kept' : ''}`
                : `Die ${i + 1}, not rolled`);
            if (!view.dice || (isNew && !view.kept[i])) {
                die.classList.remove('rolled');
            }
            if (isNew && !view.kept[i]) {
                // Starts the animation again.
                void die.offsetWidth;
                die.classList.add('rolled');
            }
        });
        const left = ROLLS - view.rolls;
        rollEl.disabled = !canPlay || !left || !keep.includes(false);
        setText(byId('rolls-left'), result ? '' : `${left} left`);
    }

    // ----- What is happening -----

    function describe({ view, result, names, canPlay, count }) {
        if (result) {
            const winners = result.winners.map((seat) => names[seat]);
            const best = totals(view.sheets[result.winners[0]]).total;
            if (!Rules.result(view)) {
                // The others left before the end.
                return `${winners[0]} ${winners[0] === 'You' ? 'win' : 'wins'}! ${result.reason}`;
            }
            return count === 1 ? `Finished with ${best} points.`
                : winners.length > 1 ? `${Party.joinNames(winners)} tie with ${best}.`
                    : `${winners[0]} ${winners[0] === 'You' ? 'win' : 'wins'} with ${best}!`;
        }
        if (!canPlay) {
            return `${names[view.turn]}'s turn.`;
        }
        const who = names[view.turn] === 'You' ? 'Your turn' : names[view.turn];
        return doubted !== null ? `Tap ${BOXES[doubted].name} again to score 0.`
            : !view.dice ? `${who}: roll the dice.`
                : view.rolls === ROLLS ? `${who}: pick a box.` : `${who}: roll again or pick a box.`;
    }

    function note({ view, result, names, viewer }) {
        const { last } = view;
        const isOwn = last?.seat === viewer && names[viewer] === 'You';
        return !last || isOwn || result || doubted !== null ? ''
            : `${names[last.seat]} scored ${last.score} in ${BOXES[last.box].name}.`;
    }

    // ----- Starting -----

    const isSeat = (value, count) => Number.isInteger(value) && value >= 0 && value < count;

    function isValidState(state, count) {
        const { sheets, left, turn, rolls, dice, kept, last } = state;
        const isScore = (score) => score === null || (Number.isInteger(score) && score >= 0 && score <= 50);
        return sheets.length === count && left.length === count && !left.includes(true)
            && sheets.every((sheet) => sheet.length === BOXES.length && sheet.every(isScore))
            && isSeat(turn, count) && isSeat(rolls, ROLLS + 1) && kept.length === DICE
            && (sheets[turn].includes(null) || Rules.result(state) !== null)
            && (rolls === 0 ? dice === null
                : dice.length === DICE && dice.every((face) => Object.hasOwn(PIPS, face)))
            && (last === null || (isSeat(last.seat, count) && isSeat(last.box, BOXES.length)));
    }

    function hear({ view: before }, { view }) {
        if (view.dice && view.rolls !== before.rolls) {
            Sound.dice();
        } else if (view.last && view.last !== before.last) {
            const { box, score: points } = view.last;
            // The boxes that take some luck.
            const isSpecial = box > UPPER && points > 0;
            (isSpecial ? Sound.good : points ? Sound.place : Sound.bad)();
        }
    }

    const party = Party.createGame({
        name: 'yacht-dice',
        hear,
        // One can play alone here, but a room waits for a second player.
        rules: {
            ...Rules,
            seats: {
                get min() {
                    return modeEl.value === 'online' ? Rules.seats.min : 1;
                },
                max: Rules.seats.max,
            },
        },
        draw,
        chooseMove: YachtDiceComputer.chooseMove,
        isValidState,
        describe,
        note,
        score: ({ view }, seat) => totals(view.sheets[seat]).total,
        isLong: ({ view }) => view.sheets.flat().some((score) => score !== null),
        get delay() {
            return info?.count > BUSY_PLAYERS ? BUSY_DELAY_MS : DELAY_MS;
        },
    });
})();
