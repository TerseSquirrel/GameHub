// Sounds shared by the games, made on the spot so there is nothing to download.
//
// Browsers stay silent until the page has been tapped or a key pressed, so
// anything played before then is skipped.
//
// The page needs game.js, sound.css and #sound, a button that turns them off and
// on. That is remembered for every game.
const Sound = (() => {
    'use strict';

    // How late a sound can be before it is better left out.
    const LATEST_MS = 1000;

    const buttonEl = document.getElementById('sound');

    let context = null;
    let isOn = GameHub.load('sound').isOn !== false;

    function unlock() {
        context ??= new AudioContext();
        if (context.state !== 'running') {
            context.resume().catch(() => {});
        }
    }

    if (globalThis.AudioContext) {
        ['pointerup', 'click', 'keydown'].forEach((type) => {
            window.addEventListener(type, unlock, { capture: true, passive: true });
        });
    }

    // When the sounds asked for so far will be over, as performance.now() counts.
    let busyUntil = 0;
    const secondsLeft = () => Math.max(0, (busyUntil - performance.now()) / 1000);

    // Calls schedule(start) once sound is on, with the time to start at. delay and
    // length are in seconds.
    async function play(delay, length, schedule) {
        const asked = performance.now();
        busyUntil = Math.max(busyUntil, asked + (delay + length) * 1000);
        if (!context || !isOn) {
            return;
        }
        try {
            await context.resume();
        } catch {
            return;
        }
        if (isOn && performance.now() - asked < LATEST_MS) {
            schedule(context.currentTime + delay);
        }
    }

    // ----- Making sounds -----

    // Goes to a volume at once, then fades to nothing.
    function fade(start, seconds, volume) {
        const gain = context.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(volume, start + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
        gain.connect(context.destination);
        return gain;
    }

    // A burst of noise around a pitch. focus is how closely it keeps to that.
    function burst(start, {
        seconds, volume, pitch, focus = 1, type = 'bandpass',
    }) {
        const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
            samples[i] = Math.random() * 2 - 1;
        }
        const noise = context.createBufferSource();
        noise.buffer = buffer;
        const filter = context.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = pitch;
        filter.Q.value = focus;
        noise.connect(filter).connect(fade(start, seconds, volume));
        noise.start(start);
    }

    // One die knocking on wood.
    const knock = (start, volume) => burst(start, {
        seconds: 0.06, volume, pitch: 1200 + Math.random() * 1600, focus: 3,
    });

    // notes is a list of pitches in hertz, played one after another. type is the
    // shape of the wave. delay, gap from one note to the next, and length of each
    // are in seconds.
    function tones(notes, {
        type = 'sine', volume = 0.25, delay = 0, gap = 0.12, length = 0.3,
    } = {}) {
        play(delay, gap * notes.length, (start) => {
            notes.forEach((pitch, i) => {
                const at = start + i * gap;
                const wave = context.createOscillator();
                wave.type = type;
                wave.frequency.value = pitch;
                wave.connect(fade(at, length, volume));
                wave.start(at);
                wave.stop(at + length);
            });
        });
    }

    // Several bursts, count of them, with gap seconds between.
    function bursts(count, gap, options, delay = 0) {
        play(delay, Math.max(count * gap, options.seconds), (start) => {
            for (let i = 0; i < count; i++) {
                burst(start + i * gap, options);
            }
        });
    }

    // ----- The sounds -----

    // Two dice bouncing to a stop, in about half a second.
    function dice() {
        play(0, 0.55, (start) => {
            for (let die = 0; die < 2; die++) {
                let at = die * 0.035;
                let gap = 0.13;
                for (let volume = 0.9; volume > 0.15; volume *= 0.72) {
                    knock(start + at, volume);
                    at += gap * (0.8 + Math.random() * 0.4);
                    gap *= 0.75;
                }
            }
        });
    }

    const WOOD = { seconds: 0.09, volume: 0.9, pitch: 750, focus: 2.5 };
    const PAPER = { seconds: 0.11, volume: 0.3, pitch: 3200, focus: 0.7 };

    // Pieces, tiles and discs being put down.
    const place = (count = 1) => bursts(Math.min(count, 7), 0.08, WOOD);
    // Cards being dealt, drawn or played.
    const card = (count = 1, delay = 0) => bursts(Math.min(count, 5), 0.09, PAPER, delay);
    // Chips clinking together.
    const chips = (count = 3) => tones(
        Array.from({ length: count }, (_, i) => [3100, 3700, 2800][i % 3]),
        { type: 'triangle', volume: 0.13, gap: 0.055, length: 0.07 });
    // Knuckles on the table, or anyone letting their turn go.
    const pass = () => bursts(2, 0.13, { ...WOOD, pitch: 320, volume: 1 });

    // This player did well, or badly.
    const good = () => tones([784, 1047], { gap: 0.09 });
    const bad = () => tones([208, 185], { type: 'sawtooth', volume: 0.1 });
    // Something of someone else's was taken, or something of this player's.
    const capture = () => tones([523, 392], { type: 'triangle', volume: 0.4, gap: 0.07 });
    const lost = () => tones([330, 208], { type: 'triangle', volume: 0.5 });
    // Worth looking up for.
    const alert = () => tones([988, 988], { gap: 0.14, length: 0.16, volume: 0.2 });

    const bite = () => tones([523, 880], { gap: 0.05, length: 0.1, volume: 0.2 });
    const splash = () => bursts(1, 0.4, { seconds: 0.45, volume: 0.35, pitch: 900, focus: 0.6 });
    const boom = () => bursts(1, 0.5, {
        seconds: 0.6, volume: 1, pitch: 220, type: 'lowpass',
    });

    // Counting down, and what comes at the end of it.
    const tick = () => tones([1200], { gap: 0.06, length: 0.06, volume: 0.15 });
    const go = () => tones([880], { length: 0.4 });
    const timeUp = () => tones([440, 440, 440], { type: 'square', volume: 0.08, gap: 0.16, length: 0.14 });

    // These wait for anything still playing.
    const turn = () => tones([659, 880], { delay: secondsLeft() });
    const win = () => tones([523, 659, 784, 1047], { delay: secondsLeft(), length: 0.45 });
    const lose = () => tones([392, 330, 262], { delay: secondsLeft(), gap: 0.2, length: 0.45 });
    const draw = () => tones([440, 440], { delay: secondsLeft(), gap: 0.2 });

    // ----- Following a game -----

    // Returns a function to call with a game's info, as described in versus.js and
    // party.js, every time it is drawn. That plays a sound when it becomes this
    // player's turn and when the game ends, and the game adds the rest:
    //   hear(before, now)  plays sounds for what changed between two infos. It can
    //                      return how many seconds to wait before those above.
    //   isTurn(info)       whether to call this player, if not whenever they can play
    // People who share a device aren't called, as it would be for every turn.
    function watch({ hear, isTurn = ({ canPlay }) => canPlay }) {
        let last = null;
        let key = '';
        let wasTurn = false;
        return (info) => {
            if (info.isWaiting) {
                last = null;
                key = '';
                wasTurn = false;
                return;
            }
            const isNow = info.mode !== 'local' && !info.result && Boolean(isTurn(info));
            const nextKey = JSON.stringify([info.mode, info.view, info.result]);
            const isCalled = isNow && !wasTurn;
            wasTurn = isNow;
            if (nextKey === key && !isCalled) {
                return;
            }
            const before = last?.mode === info.mode ? last : null;
            const isChanged = nextKey !== key;
            last = info;
            key = nextKey;
            const wait = (before && isChanged && hear?.(before, info)) || 0;
            busyUntil = Math.max(busyUntil, performance.now() + wait * 1000);
            if (info.result) {
                if (before && !before.result) {
                    end(info);
                }
            } else if (isCalled) {
                turn();
            }
        };
    }

    function end({ result, viewer, mode }) {
        const winners = result.winners ?? (result.winner === null ? [] : [result.winner]);
        if (!winners.length) {
            draw();
        } else if (mode === 'local' || winners.includes(viewer)) {
            win();
        } else {
            lose();
        }
    }

    // ----- Turning it off -----

    function drawButton() {
        buttonEl.setAttribute('aria-pressed', isOn);
        buttonEl.title = isOn ? 'Sound is on' : 'Sound is off';
    }

    buttonEl.addEventListener('click', () => {
        isOn = !isOn;
        GameHub.save('sound', { isOn });
        drawButton();
        // Shows that it works, and how loud it is.
        tones([880]);
    });
    drawButton();

    return {
        dice, place, card, chips, pass, good, bad, capture, lost, alert, bite, splash, boom,
        tick, go, timeUp, turn, watch,
    };
})();
