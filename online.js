// Playing online, shared by the two player and multiplayer games. The rooms are
// in server/.
const Online = (() => {
    'use strict';

    const SERVER = location.hostname === 'localhost'
        ? 'http://localhost:8787'
        : 'https://gamehub-rooms.damonachey-gamehub.workers.dev';

    const PING_MS = 25 * 1000;
    const PONG_WAIT_MS = 6 * 1000;
    const RETRY_MS = [500, 1000, 2000, 4000, 8000];
    const COPIED_MS = 2000;
    const LONGEST_NAME = 12;

    // Connections closed for these reasons aren't retried. server/src/room.js
    // has the same list.
    const REPLACED = 4001;
    const ENDINGS = {
        4000: 'Something went wrong. Please try again.',
        [REPLACED]: 'This game is open in another tab.',
        4003: 'That game is full.',
        4004: 'That game was not found. It may have ended.',
        4005: 'The other player left the game.',
    };

    // The room code in the page's address, if it has one.
    function linkedCode() {
        const code = location.hash.slice(1).toUpperCase();
        return /^[A-Z]{5}$/.test(code) ? code : '';
    }

    // Phones have a share sheet. It's more trouble than copying elsewhere.
    function hasShareSheet() {
        return Boolean(navigator.share) && matchMedia('(pointer: coarse)').matches;
    }

    // Fills lobbyEl with the screens for making and joining a game, and hides it
    // while there is a game to show. onChange(state) is called after each change:
    //
    //   connected  whether moves can be sent
    //   game       null until both players have joined, then the last state from
    //              the room: { seat, here, round, wins, draws, rematch, view, result }
    //   canChoose  whether getOptions() will be used for the next game
    //
    // getOptions() is how the game is set up. Whoever makes the room decides.
    //
    // A multiplayer game gives party, as { min, max } players. People then have
    // names, and the host starts each round with getOptions(). game is null until
    // this player is in a round, and otherwise has:
    //   { seat, host, players: [{ name, wins, here, left }], seats, round,
    //     isPlaying, view, result }
    function createSession({
        game, lobbyEl, onChange, party = null, getOptions = () => undefined,
    }) {
        const saveName = `${game}-online`;
        let isOpen = false;
        // The room being played in: { code, key }.
        let room = null;
        let latest = null;
        let connected = false;
        let busy = false;
        let message = '';

        let socket = null;
        let tries = 0;
        let retryTimer = 0;
        let pongTimer = 0;
        let copiedTimer = 0;

        // ----- Lobby -----

        lobbyEl.classList.add('lobby');
        lobbyEl.innerHTML = `
            <div class="lobby-start">
                <p class="lobby-message" role="alert"></p>
                <label class="lobby-name">Your name
                    <input type="text" maxlength="${LONGEST_NAME}" autocomplete="nickname"
                        spellcheck="false">
                </label>
                <button type="button" class="game-button lobby-create">${
                    party ? 'New Room' : 'Invite a Friend'}</button>
                <form class="lobby-join">
                    <label>Or enter a code
                        <input type="text" maxlength="5" autocomplete="off" autocapitalize="characters"
                            spellcheck="false" enterkeyhint="go">
                    </label>
                    <button type="submit" class="game-button">Join</button>
                </form>
            </div>
            <div class="lobby-wait" hidden>
                <div>Game code</div>
                <div class="lobby-code"></div>
                <button type="button" class="game-button lobby-share"></button>
                <input type="text" class="lobby-link" readonly hidden aria-label="Link to share">
                <ul class="lobby-players" aria-label="Players"></ul>
                <div class="lobby-status" role="status"></div>
                <button type="button" class="game-button lobby-begin">Start Game</button>
                <button type="button" class="lobby-cancel">Cancel</button>
            </div>`;
        const find = (selector) => lobbyEl.querySelector(selector);
        const createEl = find('.lobby-create');
        const joinEl = find('.lobby-join');
        const inputEl = find('.lobby-join input');
        const shareEl = find('.lobby-share');
        const linkEl = find('.lobby-link');
        const nameEl = find('.lobby-name input');
        const beginEl = find('.lobby-begin');
        find('.lobby-name').hidden = !party;
        nameEl.value = GameHub.load('player').name || '';

        function update() {
            const playing = Boolean(latest?.view);
            lobbyEl.hidden = !isOpen || playing;
            find('.lobby-start').hidden = Boolean(room);
            find('.lobby-wait').hidden = !room;
            find('.lobby-message').textContent = message;
            createEl.disabled = busy;
            joinEl.querySelector('button').disabled = busy;
            if (room) {
                find('.lobby-code').textContent = room.code;
                find('.lobby-status').textContent = describeWait();
                drawPlayers();
            }
            tell(playing);
        }

        function tell(playing) {
            const isHost = Boolean(latest) && latest.host === latest.seat && !latest.isPlaying;
            onChange({
                connected,
                game: playing ? latest : null,
                canChoose: party ? isHost : !room,
            });
        }

        function describeWait() {
            if (!connected) {
                return 'Connecting...';
            }
            if (!party) {
                return 'Waiting for the other player...';
            }
            const count = latest.players.filter(({ left }) => !left).length;
            const host = latest.players[latest.host];
            return latest.isPlaying ? 'You will join when this game ends.'
                : count < party.min ? `Waiting for ${party.min - count} more to join...`
                    : latest.host === latest.seat ? '' : `Waiting for ${host.name} to start...`;
        }

        function drawPlayers() {
            const people = (party && latest?.players) || [];
            const here = people.filter(({ left }) => !left);
            find('.lobby-players').replaceChildren(...here.map((player) => {
                const item = document.createElement('li');
                const isMe = player === people[latest.seat];
                item.textContent = `${player.name}${isMe ? ' (you)' : player.here ? '' : ' (away)'}`;
                return item;
            }));
            beginEl.hidden = !connected || !party || latest.host !== latest.seat
                || latest.isPlaying || here.length < party.min;
        }

        // Asks for a name first if there isn't one. Returns whether to go on.
        function hasName() {
            const name = nameEl.value.trim();
            if (!party || name) {
                if (party) {
                    GameHub.save('player', { name });
                }
                return true;
            }
            message = 'Please enter your name.';
            update();
            nameEl.focus();
            return false;
        }

        async function create() {
            if (!hasName()) {
                return;
            }
            busy = true;
            message = '';
            update();
            let code = '';
            try {
                const response = await fetch(`${SERVER}/rooms?game=${game}`, { method: 'POST' });
                if (response.ok) {
                    ({ code } = await response.json());
                }
            } catch {
                // Handled below, like any other failure.
            }
            busy = false;
            if (code && isOpen) {
                enter(code);
            } else {
                message = code ? '' : 'Could not start a game. Please try again.';
                update();
            }
        }

        function join() {
            const code = inputEl.value.trim().toUpperCase();
            if (!hasName()) {
                return;
            }
            if (/^[A-Z]{5}$/.test(code)) {
                inputEl.value = '';
                inputEl.blur();
                enter(code);
            } else {
                message = 'Codes have five letters.';
                update();
            }
        }

        function labelShare() {
            shareEl.textContent = hasShareSheet() ? 'Share Link' : 'Copy Link';
        }

        async function share() {
            const url = `${location.href.split('#')[0]}#${room.code}`;
            if (hasShareSheet()) {
                try {
                    await navigator.share({ title: document.title, url });
                    return;
                } catch (error) {
                    if (error.name === 'AbortError') {
                        return;
                    }
                }
            }
            try {
                await navigator.clipboard.writeText(url);
                shareEl.textContent = 'Copied!';
                clearTimeout(copiedTimer);
                copiedTimer = setTimeout(labelShare, COPIED_MS);
            } catch {
                linkEl.value = url;
                linkEl.hidden = false;
                linkEl.focus();
                linkEl.select();
            }
        }

        createEl.addEventListener('click', create);
        shareEl.addEventListener('click', share);
        find('.lobby-cancel').addEventListener('click', leave);
        beginEl.addEventListener('click', start);
        joinEl.addEventListener('submit', (event) => {
            event.preventDefault();
            join();
        });

        // ----- Room -----

        function enter(code) {
            // The key from the last visit gets the same seat back.
            const saved = GameHub.load(saveName);
            room = { code, key: saved.code === code ? saved.key : undefined };
            latest = null;
            message = '';
            tries = 0;
            linkEl.hidden = true;
            labelShare();
            history.replaceState(null, '', `#${code}`);
            connect();
        }

        function exit(reason = '') {
            disconnect();
            room = null;
            latest = null;
            message = reason;
            history.replaceState(null, '', location.pathname + location.search);
            update();
        }

        function start() {
            send({ type: 'start', options: getOptions() });
        }

        // Ends a two player game for both.
        function leave() {
            send({ type: 'leave' });
            GameHub.save(saveName, {});
            exit();
        }

        // ----- Connection -----

        function connect() {
            disconnect();
            const opened = new WebSocket(`${SERVER.replace('http', 'ws')}/rooms/${room.code}/socket?game=${game}`);
            // Ignores a connection that has since been dropped.
            const on = (type, action) => opened.addEventListener(type, (event) => {
                if (socket === opened) {
                    action(event);
                }
            });
            on('open', () => {
                send({
                    type: 'join', game, key: room.key, name: nameEl.value.trim(), options: getOptions(),
                });
                ping();
            });
            on('message', (event) => receive(event.data));
            on('close', (event) => lose(event.code));
            socket = opened;
            update();
        }

        // Doesn't wait to hear that the connection has closed, which can take
        // minutes when the network has gone.
        function disconnect() {
            const old = socket;
            socket = null;
            connected = false;
            clearTimeout(retryTimer);
            clearTimeout(pongTimer);
            old?.close();
        }

        function lose(code) {
            if (ENDINGS[code]) {
                // Another tab is still using the saved key.
                if (code !== REPLACED) {
                    GameHub.save(saveName, {});
                }
                exit(ENDINGS[code]);
                return;
            }
            disconnect();
            retryTimer = setTimeout(connect, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
            tries++;
            update();
        }

        function receive(text) {
            if (text === 'pong') {
                clearTimeout(pongTimer);
                return;
            }
            const data = JSON.parse(text);
            if (data.type === 'joined') {
                room.key = data.key;
                GameHub.save(saveName, room);
            } else if (data.type === 'state') {
                connected = true;
                tries = 0;
                latest = data;
                update();
            } else if (data.type === 'tick' && latest) {
                latest = { ...latest, view: data.view };
                tell(true);
            }
        }

        const isConnectionOpen = () => socket?.readyState === WebSocket.OPEN;

        function send(data) {
            if (isConnectionOpen()) {
                socket.send(JSON.stringify(data));
            }
        }

        // Finds out if the connection has died quietly.
        function ping() {
            if (isConnectionOpen()) {
                clearTimeout(pongTimer);
                pongTimer = setTimeout(lose, PONG_WAIT_MS);
                socket.send('ping');
            }
        }

        // Phones cut connections while the screen is off.
        function wake() {
            if (!room || document.hidden) {
                return;
            }
            if (isConnectionOpen()) {
                ping();
            } else {
                tries = 0;
                connect();
            }
        }

        setInterval(() => {
            if (!document.hidden) {
                ping();
            }
        }, PING_MS);
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('online', wake);
        // Lets the other player know straight away, even if the browser keeps
        // this page to come back to.
        window.addEventListener('pagehide', disconnect);
        window.addEventListener('pageshow', (event) => {
            if (event.persisted) {
                wake();
            }
        });

        return {
            // Joins the room in the page's address, or goes back to the last one.
            // With neither, shows the lobby.
            open() {
                isOpen = true;
                const saved = GameHub.load(saveName);
                const code = linkedCode() || saved.code;
                if (code && party && saved.code !== code) {
                    // New here, so check the name before joining.
                    inputEl.value = code;
                    message = '';
                    update();
                } else if (code) {
                    enter(code);
                } else {
                    update();
                }
            },
            // Disconnects but keeps the seat, so open() can go back to it.
            close() {
                isOpen = false;
                exit();
            },
            leave,
            start,
            // Takes out a player who has been away for a while.
            remove(seat) {
                send({ type: 'remove', seat });
            },
            play(move) {
                send({ type: 'move', move });
            },
            resign() {
                send({ type: 'resign' });
            },
            rematch() {
                send({ type: 'rematch' });
            },
        };
    }

    return { createSession, linkedCode };
})();
