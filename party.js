// What the multiplayer games share: choosing who to play, taking turns, scores,
// saving, and the text and buttons around the board. versus.js does the same for
// two players.
//
// The page needs sound.js, and #mode (a select), #new-game, #leave, #scores, #turn and #lobby,
// which is inside the board and covers it. #players, a select with how many play,
// is optional and hidden online. #variant, a select with other ways to play, is
// optional too, and online only the host can change it. The options in #mode
// decide which ways of playing are offered: 'local' for people sharing this device, 'online', and
// anything else is a level for computers in every other seat.
const Party = (() => {
    'use strict';

    const COMPUTER_DELAY_MS = 700;
    // The room also waits this long before it lets anyone be removed.
    const AWAY_MS = 20 * 1000;

    // game has:
    //   name           also the game's name in the online rooms
    //   rules          the shared rules, described in server/src/games.js
    //   draw(info)     shows the board, described below
    //   chooseMove(view, seat, level)
    //                  a computer's move, or a promise of it. It only gets what
    //                  its seat may see. In a game with tickMs it is asked before
    //                  every tick, and may return null.
    //   isValidState(state)
    //                  checks a saved game. Throwing counts as false.
    // and optionally:
    //   describe(info) replaces the text for whose turn it is, or how it ended
    //   note(info)     more text to show beside it
    //   score(info, seat)
    //                  text to show beside a player instead of rounds won
    //   hasSecrets     hides the board on a shared device until the next player
    //                  says they are holding it. It can be a function of info.
    //   delay          how long computers wait before moving, in milliseconds
    //   hear, isTurn   for the sounds, described in sound.js
    //   isLong         asks before giving up a game that isn't over. It can be a
    //                  function of info.
    //
    // info has:
    //   view           the state as this player may see it
    //   result         null, or how the round ended
    //   count          how many are playing
    //   names          what to call each seat, such as ['You', 'Computer 1']
    //   viewer         the seat this device belongs to, to draw the board from.
    //                  On a shared device it is whoever is to move.
    //   me             the seat that would move here now
    //   canPlay        whether it can
    //   mode           the value chosen in #mode
    //   isWaiting      whether the lobby is covering the board
    //
    // Returns { play(move, seat), redraw() }. play does nothing if it isn't
    // allowed. seat is only for games where people share a device and play at once.
    function createGame(game) {
        const { rules } = game;
        const byId = (id) => document.getElementById(id);
        const modeEl = byId('mode');
        const playersEl = byId('players');
        const newGameEl = byId('new-game');
        const leaveEl = byId('leave');
        const scoresEl = byId('scores');
        const lobbyEl = byId('lobby');
        const variantEl = byId('variant');
        const modes = [...modeEl.options].map((option) => option.value);
        const playSounds = Sound.watch(game);
        const getOptions = () => ({ variant });

        let variant = variantEl?.value;
        let mode = modes[0];
        // The game on this device. An online one belongs to its room.
        let local = newLocal(Number(playersEl?.value) || rules.seats.min);
        let online = { connected: false, game: null };
        let computerTimer = 0;
        let clock = null;
        // Goes up with every change, so a slow computer move for an old state
        // can be thrown away.
        let version = 0;
        // Who said they were holding a shared device.
        let holder = null;
        // When each online player was first seen to be away, by seat.
        const awaySince = new Map();

        const isComputer = () => mode !== 'local' && mode !== 'online';
        const canAct = (state, seat) => (rules.canAct
            ? rules.canAct(state, seat) : state.turn === seat);

        // ----- Playing on this device -----

        function newLocal(count, wins = Array(count).fill(0), starter = 0) {
            return {
                count, wins, starter, state: rules.start(starter, count, getOptions()),
            };
        }

        function changeLocal(state) {
            local.state = state;
            const result = rules.result(state);
            result?.winners.forEach((seat) => {
                local.wins[seat]++;
            });
            return result;
        }

        function playLocal(seat, move) {
            const next = rules.result(local.state) ? null : rules.play(local.state, seat, move);
            if (next) {
                changeLocal(next);
                refresh();
            }
        }

        function refresh() {
            version++;
            save();
            draw();
            startComputers();
            startClock();
        }

        function save() {
            GameHub.save(game.name, { mode, variant, local });
        }

        function startComputers() {
            clearTimeout(computerTimer);
            if (!isComputer() || rules.tickMs || rules.result(local.state)) {
                return;
            }
            const seat = local.wins.findIndex((_, i) => i > 0 && canAct(local.state, i));
            if (seat < 0) {
                return;
            }
            const started = version;
            computerTimer = setTimeout(async () => {
                const move = await game.chooseMove(rules.view(local.state, seat, false), seat, mode);
                if (started === version) {
                    playLocal(seat, move);
                }
            }, game.delay ?? COMPUTER_DELAY_MS);
        }

        // ----- Games that run by themselves -----

        function startClock() {
            const isRunning = rules.tickMs && mode !== 'online' && !rules.result(local.state);
            if (!isRunning) {
                clearInterval(clock);
                clock = null;
            } else if (!clock) {
                clock = setInterval(tick, rules.tickMs);
            }
        }

        function tick() {
            if (document.hidden || GameHub.isPopupOpen()) {
                return;
            }
            let { state } = local;
            for (let seat = 1; isComputer() && seat < local.count; seat++) {
                const move = canAct(state, seat)
                    ? game.chooseMove(rules.view(state, seat, false), seat, mode) : null;
                state = (move !== null && rules.play(state, seat, move)) || state;
            }
            if (changeLocal(rules.tick(state))) {
                refresh();
            } else {
                draw();
            }
        }

        // ----- Playing online -----

        const session = Online.createSession({
            game: game.name,
            lobbyEl,
            party: rules.seats,
            getOptions,
            onChange(state) {
                online = state;
                if (mode === 'online') {
                    draw();
                }
            },
        });

        // ----- Drawing -----

        function currentInfo() {
            if (mode === 'online' && online.game) {
                const { seat, seats, players, view, result } = online.game;
                return {
                    view,
                    result,
                    count: seats,
                    names: players.slice(0, seats)
                        .map((player, i) => (i === seat ? 'You' : player.name)),
                    wins: players.map((player) => player.wins),
                    viewer: seat,
                    me: seat,
                    canPlay: online.connected && !result && canAct(view, seat),
                    mode,
                    isWaiting: false,
                };
            }
            const { state, wins, count } = local;
            const isWaiting = mode === 'online';
            const result = isWaiting ? null : rules.result(state);
            const next = wins.findIndex((_, seat) => canAct(state, seat));
            const me = mode === 'local' && !rules.tickMs ? Math.max(0, next) : 0;
            return {
                view: rules.view(state, me, Boolean(result)),
                result,
                count,
                names: wins.map((_, seat) => (mode === 'local' ? `Player ${seat + 1}`
                    : seat === 0 ? 'You' : `Computer${count > 2 ? ` ${seat}` : ''}`)),
                wins,
                viewer: me,
                me,
                canPlay: !isWaiting && !result && canAct(state, me),
                mode,
                isWaiting,
            };
        }

        const hasSecrets = (info) => (typeof game.hasSecrets === 'function'
            ? game.hasSecrets(info) : Boolean(game.hasSecrets));

        const mustPassOn = (info) => mode === 'local' && !info.result && hasSecrets(info)
            && holder !== info.me;

        function draw() {
            const info = currentInfo();
            // Once everyone has been looking, the next hand needs covering again.
            if (!hasSecrets(info)) {
                holder = null;
            }
            const mustPass = mustPassOn(info);
            passEl.hidden = !mustPass;
            if (mustPass) {
                passEl.querySelector('p').textContent = `Pass to ${info.names[info.me]}`;
            } else {
                game.draw(info);
            }
            drawScores(info);
            const parts = info.isWaiting ? []
                : mode === 'online' && !online.connected ? ['Reconnecting...']
                    : [game.describe?.(info) ?? describe(info), mustPass ? '' : game.note?.(info),
                        info.result && mode === 'online' ? describeNext() : ''];
            setText(byId('turn'), parts.filter(Boolean).join(' '));
            drawButtons(info);
            if (mode !== 'online' || online.connected || info.isWaiting) {
                playSounds(info);
            }
        }

        function describe({ view, result, names }) {
            if (result) {
                const winners = result.winners.map((seat) => names[seat]);
                const who = winners.length === 0 ? 'Nobody wins.'
                    : winners.length > 1 ? `${joinNames(winners)} win!`
                        : winners[0] === 'You' ? 'You win!' : `${winners[0]} wins!`;
                return [who, result.reason].filter(Boolean).join(' ');
            }
            const movers = names.filter((_, seat) => canAct(view, seat));
            return movers.includes('You') ? 'Your turn'
                : movers.length === 1 ? `${movers[0]}'s turn`
                    : movers.length ? `Waiting for ${joinNames(movers)}` : '';
        }

        function describeNext() {
            const { host, seat, players } = online.game;
            return host === seat ? '' : `Waiting for ${players[host].name} to start the next game.`;
        }

        // Only touches the page if something changed, as some games draw often.
        function setText(el, text) {
            if (el.textContent !== text) {
                el.textContent = text;
            }
        }

        let scoresKey = '';

        function drawScores(info) {
            const people = info.isWaiting ? [] : info.names.map((name, seat) => {
                const player = mode === 'online' ? online.game.players[seat] : null;
                return {
                    name,
                    seat,
                    score: String(game.score?.(info, seat) ?? info.wins[seat]),
                    isNext: !info.result && !rules.tickMs && canAct(info.view, seat),
                    state: player?.left ? 'left' : player && !player.here ? 'away' : '',
                    canRemove: noteAway(seat, player),
                };
            });
            const key = JSON.stringify(people);
            if (key === scoresKey) {
                return;
            }
            scoresKey = key;
            scoresEl.replaceChildren(...people.map(drawPlayer));
        }

        function drawPlayer({
            name, seat, score, isNext, state, canRemove,
        }) {
            const el = document.createElement('div');
            el.className = 'player';
            el.dataset.seat = seat;
            el.classList.toggle('next', isNext);
            el.classList.toggle('gone', state !== '');
            const nameEl = document.createElement('span');
            nameEl.className = 'player-name';
            nameEl.textContent = state ? `${name} (${state})` : name;
            const scoreEl = document.createElement('span');
            scoreEl.className = 'player-score';
            scoreEl.textContent = score;
            el.append(nameEl, scoreEl);
            if (isNext) {
                el.setAttribute('aria-current', 'true');
            }
            if (canRemove) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'player-remove';
                button.textContent = 'Remove';
                button.setAttribute('aria-label', `Remove ${name}, who is away`);
                button.addEventListener('click', () => session.remove(seat));
                el.append(button);
            }
            return el;
        }

        // Returns whether a player has been away long enough to be removed.
        function noteAway(seat, player) {
            if (!player || player.here || player.left) {
                awaySince.delete(seat);
                return false;
            }
            if (!awaySince.has(seat)) {
                awaySince.set(seat, Date.now());
                // A second later than the room, so it agrees.
                setTimeout(() => mode === 'online' && draw(), AWAY_MS + 1100);
            }
            return Date.now() - awaySince.get(seat) > AWAY_MS + 1000;
        }

        function drawButtons({ result, isWaiting }) {
            const isOnline = mode === 'online';
            const isHost = isOnline && online.game?.host === online.game?.seat;
            const people = online.game?.players.filter(({ left }) => !left).length;
            newGameEl.hidden = isOnline && (isWaiting || !result || !isHost);
            newGameEl.disabled = isOnline && (!online.connected || people < rules.seats.min);
            setText(newGameEl, isOnline ? 'Next Game' : 'New Game');
            leaveEl.hidden = !isOnline || isWaiting;
            if (playersEl) {
                playersEl.hidden = isOnline;
                playersEl.value = local.count;
            }
            if (variantEl) {
                variantEl.hidden = isOnline && !online.canChoose;
                variantEl.value = variant;
            }
            modeEl.value = mode;
        }

        // ----- Sharing a device -----

        const passEl = document.createElement('div');
        passEl.className = 'pass-cover';
        passEl.hidden = true;
        passEl.innerHTML = '<p></p><button type="button" class="game-button">I\'m Ready</button>';
        passEl.querySelector('button').addEventListener('click', () => {
            holder = currentInfo().me;
            draw();
        });
        lobbyEl.after(passEl);

        // ----- Input -----

        function play(move, seat) {
            const info = currentInfo();
            const { canPlay, me } = info;
            if (mode === 'online') {
                if (canPlay) {
                    session.play(move);
                }
                return;
            }
            const mover = mode === 'local' && seat !== undefined ? seat : me;
            // A second tap mustn't move for the next player.
            if (!canAct(local.state, mover) || mustPassOn(info)) {
                return;
            }
            if (rules.tickMs) {
                local.state = rules.play(local.state, mover, move) || local.state;
            } else {
                playLocal(mover, move);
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
            holder = null;
            if (mode === 'online') {
                session.open();
            } else if (wasOnline) {
                session.close();
            }
        }

        function restart(count, isSame) {
            holder = null;
            // Take turns at starting.
            local = isSame ? newLocal(count, local.wins, (local.starter + 1) % count)
                : newLocal(count);
            refresh();
        }

        modeEl.addEventListener('change', () => {
            const next = modeEl.value;
            const change = () => {
                setMode(next);
                if (mode === 'online') {
                    refresh();
                } else {
                    restart(local.count, false);
                }
            };
            // An online game is kept to come back to.
            if (mode === 'online') {
                change();
                return;
            }
            modeEl.value = mode;
            confirm('Change players?', 'Change', change);
        });
        playersEl?.addEventListener('change', () => {
            const count = Number(playersEl.value);
            playersEl.value = local.count;
            confirm('Change players?', 'Change', () => restart(count, false));
        });
        variantEl?.addEventListener('change', () => {
            const next = variantEl.value;
            const change = () => {
                variant = next;
                if (mode === 'online') {
                    refresh();
                } else {
                    restart(local.count, false);
                }
            };
            variantEl.value = variant;
            // Online it is for the next game, so nothing is lost.
            if (mode === 'online') {
                change();
            } else {
                confirm('Change the rules?', 'Change', change);
            }
        });
        newGameEl.addEventListener('click', () => {
            if (mode === 'online') {
                session.start();
            } else {
                confirm('New game?', 'New Game', () => restart(local.count, true));
            }
        });
        leaveEl.addEventListener('click', () => confirm('Leave?', 'Leave', session.leave));

        // Following an invitation while the page is already open.
        window.addEventListener('hashchange', () => {
            if (Online.linkedCode()) {
                setMode('online');
                refresh();
            }
        });
        if (rules.tickMs) {
            window.addEventListener('pagehide', save);
        }

        // ----- Starting -----

        const isCount = (value) => Number.isInteger(value) && value >= 0;

        function isValid(saved) {
            try {
                const { count, wins, starter } = saved;
                return isCount(count) && count >= rules.seats.min && count <= rules.seats.max
                    && wins.length === count && wins.every(isCount)
                    && isCount(starter) && starter < count
                    && Boolean(game.isValidState(saved.state, count));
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
            local = isValid(saved.local) ? saved.local : newLocal(local.count);
            // An invitation goes straight to its game.
            setMode(Online.linkedCode() ? 'online'
                : modes.includes(saved.mode) ? saved.mode : modes[0]);
            refresh();
        });

        return { play, redraw: draw };
    }

    function joinNames(names) {
        return names.length < 2 ? names.join('')
            : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    }

    return { createGame, joinNames };
})();
