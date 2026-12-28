// What the two player games share: choosing an opponent, taking turns, keeping
// score, saving, and the text and buttons around the board.
//
// The page needs sound.js, and #mode (a select), #new-game, #leave, #turn, #lobby, #name0,
// #wins0, #name1 and #wins1. #draws and #resign are optional. The options in
// #mode decide which ways of playing are offered: 'local' for two people on this
// device, 'online', and anything else is a level for the computer. #variant, a
// select with other ways to set the game up, is optional too.
const Versus = (() => {
    'use strict';

    // Against the computer, the player has seat 0.
    const COMPUTER = 1;
    const COMPUTER_DELAY_MS = 450;

    // game has:
    //   name           also the game's name in the online rooms
    //   rules          the shared rules, described in server/src/games.js
    //   draw(info)     shows the board, described below
    //   chooseMove(view, seat, level)
    //                  the computer's move, or a promise of it. It only gets
    //                  what its seat may see.
    //   isValidState(state)
    //                  checks a saved game. Throwing counts as false.
    //   sideName(view, seat)
    //                  such as 'X' or 'White', shown with whose turn it is
    // and optionally:
    //   note(info)     more text to show beside whose turn it is
    //   hear, isTurn   for the sounds, described in sound.js
    //   isLong         asks before giving up a game that isn't over. It can be a
    //                  function of info, such as to only ask after the first move.
    //
    // info has:
    //   view           the state as this player may see it
    //   result         null, or how the game ended
    //   viewer         the seat this device belongs to, to draw the board from.
    //                  It is 0 when two people share the device.
    //   me             the seat that would move here now
    //   canPlay        whether it can
    //   mode           the value chosen in #mode
    //   names          what to call each seat, such as ['You', 'Computer']
    //   isWaiting      whether the online lobby is covering the board
    //
    // Returns { play(move), redraw() }. play does nothing if it isn't allowed.
    function createGame(game) {
        const { rules } = game;
        const byId = (id) => document.getElementById(id);
        const modeEl = byId('mode');
        const newGameEl = byId('new-game');
        const leaveEl = byId('leave');
        const resignEl = byId('resign');
        const variantEl = byId('variant');
        const modes = [...modeEl.options].map((option) => option.value);
        const playSounds = Sound.watch(game);
        const getOptions = () => ({ variant });

        let variant = variantEl?.value;
        let mode = modes[0];
        // The game on this device. An online one belongs to its room.
        let local = newLocal();
        let online = { connected: false, game: null };
        let computerTimer = 0;
        // Goes up with every change, so a slow computer move for an old state
        // can be thrown away.
        let version = 0;

        const isComputer = () => mode !== 'local' && mode !== 'online';
        const canAct = (state, seat) => (rules.canAct
            ? rules.canAct(state, seat) : state.turn === seat);

        // ----- Playing on this device -----

        function newLocal() {
            return {
                state: rules.start(0, getOptions()), starter: 0, wins: [0, 0], draws: 0,
            };
        }

        function playLocal(seat, move) {
            const next = rules.result(local.state) ? null : rules.play(local.state, seat, move);
            if (!next) {
                return;
            }
            local.state = next;
            const result = rules.result(next);
            if (result && result.winner === null) {
                local.draws++;
            } else if (result) {
                local.wins[result.winner] += result.points ?? 1;
            }
            refresh();
        }

        function refresh() {
            version++;
            GameHub.save(game.name, { mode, variant, local });
            draw();
            startComputer();
        }

        function startComputer() {
            clearTimeout(computerTimer);
            if (!isComputer() || rules.result(local.state) || !canAct(local.state, COMPUTER)) {
                return;
            }
            const started = version;
            computerTimer = setTimeout(async () => {
                const view = rules.view(local.state, COMPUTER);
                const move = await game.chooseMove(view, COMPUTER, mode);
                if (started === version) {
                    playLocal(COMPUTER, move);
                }
            }, COMPUTER_DELAY_MS);
        }

        // ----- Playing online -----

        const session = Online.createSession({
            game: game.name,
            lobbyEl: byId('lobby'),
            getOptions,
            onChange(state) {
                online = state;
                if (mode === 'online') {
                    draw();
                }
            },
        });

        // ----- Drawing -----

        // names are in seat order.
        function currentGame() {
            if (mode === 'online') {
                const room = online.game;
                if (!room) {
                    const empty = newLocal();
                    return {
                        ...empty, view: rules.view(empty.state, 0), result: null,
                        viewer: 0, me: 0, canPlay: false, names: ['You', 'Friend'],
                    };
                }
                const me = room.seat;
                return {
                    view: room.view,
                    result: room.result,
                    wins: room.wins,
                    draws: room.draws,
                    viewer: me,
                    me,
                    canPlay: online.connected && !room.result && canAct(room.view, me),
                    names: me === 0 ? ['You', 'Friend'] : ['Friend', 'You'],
                };
            }
            const { state, wins, draws } = local;
            const me = !isComputer() && canAct(state, 1) && !canAct(state, 0) ? 1 : 0;
            const result = rules.result(state);
            return {
                view: rules.view(state, me, Boolean(result)),
                result,
                wins,
                draws,
                viewer: 0,
                me,
                canPlay: !result && canAct(state, me),
                names: isComputer() ? ['You', 'Computer'] : ['Player 1', 'Player 2'],
            };
        }

        function currentInfo() {
            const {
                view, result, viewer, me, canPlay, names, wins, draws,
            } = currentGame();
            const isWaiting = mode === 'online' && !online.game;
            return {
                view, result, viewer, me, canPlay, names, wins, draws, mode, isWaiting,
            };
        }

        function draw() {
            const info = currentInfo();
            game.draw(info);

            // This player's score is always on the left.
            [info.viewer, 1 - info.viewer].forEach((seat, i) => {
                byId(`name${i}`).textContent = info.names[seat];
                byId(`wins${i}`).textContent = info.wins[seat];
            });
            if (byId('draws')) {
                byId('draws').textContent = info.draws;
            }
            byId('turn').textContent = mode === 'online' ? describeOnline(info) : describe(info);
            drawButtons(info.result);
            if (mode !== 'online' || online.connected || info.isWaiting) {
                playSounds(info);
            }
        }

        function describe(info) {
            const { view, result, names, me } = info;
            const parts = [];
            if (result) {
                const name = names[result.winner];
                parts.push(result.winner === null ? 'A draw!'
                    : name === 'You' ? 'You win!' : `${name} wins!`, result.reason);
            } else {
                const seat = canAct(view, me) ? me : 1 - me;
                const name = names[seat];
                const side = game.sideName(view, seat);
                parts.push(`${name === 'You' ? 'Your' : `${name}'s`} turn${side ? ` (${side})` : ''}`);
            }
            parts.push(game.note?.(info));
            return parts.filter(Boolean).join(' ');
        }

        function describeOnline(info) {
            if (!online.game) {
                return '';
            }
            if (!online.connected) {
                return 'Reconnecting...';
            }
            const friend = 1 - info.me;
            const text = describe(info);
            if (!online.game.here[friend]) {
                return info.canPlay || info.result ? `${text} Your friend is away.`
                    : 'Your friend is away. Waiting...';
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
            if (resignEl) {
                resignEl.hidden = !(isOnline && online.game && !result);
                resignEl.disabled = !online.connected;
            }
            modeEl.value = mode;
            if (variantEl) {
                variantEl.hidden = isOnline && !online.canChoose;
                variantEl.value = variant;
            }
        }

        // ----- Input -----

        function play(move) {
            const { canPlay, me } = currentGame();
            if (!canPlay) {
                return;
            }
            if (mode === 'online') {
                session.play(move);
            } else {
                playLocal(me, move);
            }
        }

        // Long games ask first, unless there is nothing to lose.
        function confirm(title, label, onConfirm) {
            const info = currentInfo();
            const isLong = typeof game.isLong === 'function' ? game.isLong(info) : game.isLong;
            if (!isLong || info.result) {
                onConfirm();
                return;
            }
            GameHub.showPopup({
                title,
                message: 'This game is not finished.',
                buttons: [{ label: 'Keep Playing' }, { label, onClick: onConfirm }],
            });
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

        // Take turns at starting.
        function nextRound() {
            const starter = 1 - local.starter;
            local = { ...local, starter, state: rules.start(starter, getOptions()) };
            refresh();
        }

        modeEl.addEventListener('change', () => {
            const next = modeEl.value;
            const change = () => {
                setMode(next);
                if (mode !== 'online') {
                    local = newLocal();
                }
                refresh();
            };
            // An online game is kept to come back to.
            if (mode === 'online') {
                change();
                return;
            }
            modeEl.value = mode;
            confirm('Change opponent?', 'Change', change);
        });
        variantEl?.addEventListener('change', () => {
            const next = variantEl.value;
            const change = () => {
                variant = next;
                if (mode !== 'online') {
                    local = newLocal();
                }
                refresh();
            };
            variantEl.value = variant;
            // Online it is for the next room, so nothing is lost.
            if (mode === 'online') {
                change();
            } else {
                confirm('Change the game?', 'Change', change);
            }
        });
        newGameEl.addEventListener('click', () => {
            if (mode === 'online') {
                session.rematch();
            } else {
                confirm('New game?', 'New Game', nextRound);
            }
        });
        leaveEl.addEventListener('click', () => confirm('Leave?', 'Leave', session.leave));
        resignEl?.addEventListener('click', () => confirm('Resign?', 'Resign', session.resign));

        // Following an invitation while the page is already open.
        window.addEventListener('hashchange', () => {
            if (Online.linkedCode()) {
                setMode('online');
                refresh();
            }
        });

        // ----- Starting -----

        const isCount = (value) => Number.isInteger(value) && value >= 0;

        function isValid(saved) {
            try {
                return (saved.starter === 0 || saved.starter === 1)
                    && saved.wins.length === 2 && saved.wins.every(isCount)
                    && isCount(saved.draws) && Boolean(game.isValidState(saved.state));
            } catch {
                return false;
            }
        }

        // Waits for the page's own script to finish, since draw() may use
        // things it sets up after calling createGame.
        queueMicrotask(() => {
            const saved = GameHub.load(game.name);
            if ([...(variantEl?.options ?? [])].some(({ value }) => value === saved.variant)) {
                ({ variant } = saved);
            }
            local = isValid(saved.local) ? saved.local : newLocal();
            // An invitation goes straight to its game.
            setMode(Online.linkedCode() ? 'online'
                : modes.includes(saved.mode) ? saved.mode : modes[0]);
            refresh();
        });

        return { play, redraw: draw };
    }

    return { createGame };
})();
