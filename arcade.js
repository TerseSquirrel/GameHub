// The play and pause loop shared by the arcade games.
//
// The page needs a #cover button holding #cover-title and #cover-text, and a
// #pause button.
const Arcade = (() => {
    'use strict';

    // A longer gap than this means the browser was busy, so it isn't played.
    const LONGEST_STEP_MS = 100;

    // Matches a canvas to its size on the page and clears it. Returns its
    // drawing context and size in page pixels.
    function prepare(canvas) {
        const scale = window.devicePixelRatio || 1;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const across = Math.round(width * scale);
        const down = Math.round(height * scale);
        if (canvas.width !== across || canvas.height !== down) {
            canvas.width = across;
            canvas.height = down;
        }
        const context = canvas.getContext('2d');
        context.setTransform(scale, 0, 0, scale, 0, 0);
        context.clearRect(0, 0, width, height);
        return { context, width, height };
    }

    // game has:
    //   update(milliseconds)   moves the game on
    //   draw()
    //   onPause()              called when play stops for a pause, to save
    // P and Escape pause and resume. So does leaving the page, which only pauses.
    function createLoop(game) {
        const coverEl = document.getElementById('cover');
        const titleEl = document.getElementById('cover-title');
        const textEl = document.getElementById('cover-text');
        const pauseEl = document.getElementById('pause');
        let playing = false;
        let ready = false;
        let lastFrame = 0;
        let request = 0;

        function frame(now) {
            if (!playing) {
                return;
            }
            const elapsed = Math.min(LONGEST_STEP_MS, Math.max(0, now - lastFrame));
            lastFrame = now;
            game.update(elapsed);
            game.draw();
            if (playing) {
                request = requestAnimationFrame(frame);
            }
        }

        // Shows the cover, and waits for it to be pressed.
        function wait(title, text = '') {
            playing = false;
            ready = true;
            cancelAnimationFrame(request);
            titleEl.textContent = title;
            textEl.textContent = text;
            coverEl.hidden = false;
            pauseEl.disabled = true;
        }

        function play() {
            if (playing || !ready || GameHub.isPopupOpen()) {
                return;
            }
            playing = true;
            coverEl.hidden = true;
            pauseEl.disabled = false;
            // Otherwise Space or Enter would press the button again.
            document.activeElement.blur();
            lastFrame = performance.now();
            request = requestAnimationFrame(frame);
        }

        function pause() {
            if (playing) {
                wait('Resume', 'Paused');
                game.onPause();
                game.draw();
            }
        }

        // Ends the game. Nothing plays until wait() is called again.
        function stop() {
            playing = false;
            ready = false;
            cancelAnimationFrame(request);
            pauseEl.disabled = true;
        }

        coverEl.addEventListener('click', play);
        pauseEl.addEventListener('click', pause);
        document.addEventListener('keydown', (event) => {
            if ((event.code === 'KeyP' || event.code === 'Escape') && !event.repeat
                && !event.ctrlKey && !event.altKey && !event.metaKey) {
                (playing ? pause : play)();
            }
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                pause();
            }
        });
        window.addEventListener('blur', pause);
        window.addEventListener('pagehide', pause);

        return {
            wait, play, pause, stop, isPlaying: () => playing,
        };
    }

    return { prepare, createLoop };
})();
