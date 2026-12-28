// Finding a game: a search box, and links that jump to each section.
(() => {
    'use strict';

    const searchEl = document.getElementById('search');
    const noneEl = document.getElementById('no-games');
    const sections = [...document.querySelectorAll('.games')].map((el) => ({
        el,
        linkEl: document.querySelector(`.jump[href="#${el.id}"]`),
        tiles: [...el.querySelectorAll('.tile')].map((tileEl) => ({
            el: tileEl,
            name: wordsOf(tileEl.textContent),
            kind: wordsOf(tileEl.dataset.kind ?? ''),
        })),
    }));

    // Lowercase words, without anything that people may leave out, as in Liar's.
    function wordsOf(text) {
        return text.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? [];
    }

    // Every word typed has to start a word of the name or kind. Three letters or
    // more can also be anywhere in the name, so that "free cell" and "doku" work.
    function isMatch({ name, kind }, typed) {
        const letters = typed.join('');
        return typed.every((part) => [...name, ...kind].some((word) => word.startsWith(part)))
            || (letters.length >= 3 && name.join('').includes(letters));
    }

    function filter() {
        const typed = wordsOf(searchEl.value);
        let count = 0;
        sections.forEach(({ el, tiles }) => {
            let shown = 0;
            tiles.forEach((tile) => {
                const isShown = isMatch(tile, typed);
                tile.el.hidden = !isShown;
                shown += isShown;
            });
            // A section with no games yet still shows when not searching.
            el.hidden = typed.length > 0 && !shown;
            count += shown;
        });
        noneEl.hidden = count > 0;
        markSection();
    }

    // Shows which section is on the screen.
    function markSection() {
        const top = document.querySelector('.finder').getBoundingClientRect().bottom + 40;
        const isAtEnd = scrollY > 0
            && scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
        const here = sections.filter(({ el, linkEl }) => linkEl && !el.hidden
            && (isAtEnd || el.getBoundingClientRect().top <= top)).at(-1);
        sections.forEach((section) => {
            if (section === here) {
                section.linkEl.setAttribute('aria-current', 'true');
            } else {
                section.linkEl?.removeAttribute('aria-current');
            }
        });
    }

    searchEl.addEventListener('input', () => {
        filter();
        // The results start at the top, wherever the page was.
        if (scrollY > 0) {
            scrollTo(0, 0);
        }
    });

    searchEl.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            searchEl.value = '';
            filter();
        }
    });

    // Enter opens the first game found.
    document.querySelector('.finder').addEventListener('submit', (event) => {
        event.preventDefault();
        const first = document.querySelector('.games:not([hidden]) .tile:not([hidden])');
        if (first && wordsOf(searchEl.value).length) {
            first.click();
        }
    });

    // Jumping to a section shows all of it again.
    document.querySelectorAll('.jump').forEach((linkEl) => {
        linkEl.addEventListener('click', (event) => {
            event.preventDefault();
            searchEl.value = '';
            filter();
            document.querySelector(linkEl.hash).scrollIntoView({
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            });
        });
    });

    window.addEventListener('scroll', markSection, { passive: true });
    window.addEventListener('resize', markSection);
    // The browser can put back what was typed when coming back from a game.
    window.addEventListener('pageshow', filter);
    filter();
})();
