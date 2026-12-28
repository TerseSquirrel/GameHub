// Helpers shared by every game page.
const GameHub = (() => {
    'use strict';

    // ----- Saving -----

    function load(name) {
        try {
            return JSON.parse(localStorage.getItem(`gamehub.${name}`)) || {};
        } catch {
            return {};
        }
    }

    function save(name, data) {
        try {
            localStorage.setItem(`gamehub.${name}`, JSON.stringify(data));
        } catch {
            // Storage can be blocked or full. Games still work without it.
        }
    }

    // ----- Popup -----

    const popupEl = document.createElement('div');
    popupEl.className = 'game-over-overlay';
    popupEl.id = 'popup';
    popupEl.setAttribute('role', 'dialog');
    popupEl.setAttribute('aria-modal', 'true');
    popupEl.setAttribute('aria-labelledby', 'popup-title');
    popupEl.innerHTML = `
        <div class="game-over-content">
            <div class="game-over-title" id="popup-title"></div>
            <p id="popup-message"></p>
            <div class="popup-buttons"></div>
        </div>`;
    document.body.append(popupEl);

    let popupTimer = 0;

    function isPopupOpen() {
        return popupEl.classList.contains('visible');
    }

    // Closes the popup, or cancels one that is still waiting to open.
    function hidePopup() {
        clearTimeout(popupTimer);
        if (isPopupOpen()) {
            popupEl.classList.remove('visible');
            document.activeElement.blur();
        }
    }

    // buttons is a list of { label, onClick }. Every button closes the popup.
    function showPopup({ title, message, lost = false, buttons, delay = 0 }) {
        hidePopup();
        popupTimer = setTimeout(() => {
            const titleEl = popupEl.querySelector('#popup-title');
            titleEl.textContent = title;
            titleEl.classList.toggle('lose', lost);
            titleEl.classList.toggle('win', !lost);
            popupEl.querySelector('#popup-message').textContent = message;
            const buttonEls = buttons.map(({ label, onClick }) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'game-button';
                button.textContent = label;
                button.addEventListener('click', () => {
                    hidePopup();
                    if (onClick) {
                        onClick();
                    }
                });
                return button;
            });
            popupEl.querySelector('.popup-buttons').replaceChildren(...buttonEls);
            popupEl.classList.add('visible');
            buttonEls[0].focus();
        }, delay);
    }

    popupEl.addEventListener('click', (event) => {
        if (event.target === popupEl) {
            hidePopup();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && isPopupOpen()) {
            hidePopup();
        }
    });

    // ----- Timer -----

    function formatTime(seconds) {
        const pad = (value) => String(value).padStart(2, '0');
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor(seconds / 60) % 60;
        const rest = pad(Math.floor(seconds) % 60);
        return hours ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
    }

    // Counts up in the given element, and pauses while the page is hidden.
    // onHide is called when that happens, so the game can save its progress.
    function createTimer(el, onHide) {
        let elapsed = 0;
        let startedAt = null;
        let running = false;

        const seconds = () => Math.floor(
            (elapsed + (startedAt === null ? 0 : performance.now() - startedAt)) / 1000,
        );
        const draw = () => {
            el.textContent = formatTime(seconds());
        };
        const pause = () => {
            if (startedAt !== null) {
                elapsed += performance.now() - startedAt;
                startedAt = null;
            }
        };
        const resume = () => {
            if (running && startedAt === null && !document.hidden) {
                startedAt = performance.now();
            }
        };

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                pause();
                onHide();
            } else {
                resume();
            }
        });
        setInterval(draw, 250);

        return {
            seconds,
            start() {
                running = true;
                resume();
            },
            stop() {
                pause();
                running = false;
                draw();
            },
            reset(startSeconds = 0) {
                running = false;
                startedAt = null;
                elapsed = startSeconds * 1000;
                draw();
            },
        };
    }

    return { load, save, showPopup, hidePopup, isPopupOpen, formatTime, createTimer };
})();
