// Sounds shared by the games, made on the spot so there is nothing to download.
//
// Browsers stay silent until the page has been tapped or a key pressed, so
// anything played before then is skipped.
const Sound = (() => {
    'use strict';

    // How late a sound can be before it is better left out.
    const LATEST_MS = 1000;

    let context = null;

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

    // Calls schedule(start) once sound is on, with the time to start at.
    async function play(delay, schedule) {
        if (!context) {
            return;
        }
        const asked = performance.now();
        try {
            await context.resume();
        } catch {
            return;
        }
        if (performance.now() - asked < LATEST_MS) {
            schedule(context.currentTime + delay);
        }
    }

    // Goes to a volume at once, then fades to nothing.
    function fade(start, seconds, volume) {
        const gain = context.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(volume, start + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
        gain.connect(context.destination);
        return gain;
    }

    // One die knocking on wood.
    function knock(start, volume) {
        const seconds = 0.06;
        const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
            samples[i] = Math.random() * 2 - 1;
        }
        const noise = context.createBufferSource();
        noise.buffer = buffer;
        const filter = context.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1200 + Math.random() * 1600;
        filter.Q.value = 3;
        noise.connect(filter).connect(fade(start, seconds, volume));
        noise.start(start);
    }

    // Two dice bouncing to a stop, in about half a second.
    function dice() {
        play(0, (start) => {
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

    // notes is a list of pitches in hertz, played one after another. type is the
    // shape of the wave, and delay is in seconds.
    function tones(notes, { type = 'sine', volume = 0.25, delay = 0 } = {}) {
        play(delay, (start) => {
            notes.forEach((pitch, i) => {
                const at = start + i * 0.12;
                const wave = context.createOscillator();
                wave.type = type;
                wave.frequency.value = pitch;
                wave.connect(fade(at, 0.3, volume));
                wave.start(at);
                wave.stop(at + 0.3);
            });
        });
    }

    return { dice, tones };
})();
