# Game Hub

A collection of simple games that run in your web browser.

Play it here: https://achey.net/GameHub/

## Status

All the one player games are playable. The other games on the index page are "Coming Soon" placeholders.

## How it works

- **Client-side only.** Every game runs entirely in the browser. There is no server component: no backend, database or accounts.
- **Desktop and mobile.** Every game will be optimized for both, with layouts that fit the screen and support for touch as well as mouse and keyboard.
- **Static files.** The site is plain files hosted on GitHub Pages.
- **Native JavaScript, for now.** Games will be written in plain HTML, CSS and JavaScript, with no frameworks and no build step. That may change if a game needs more.

## Running locally

Clone the repository and open `index.html` in a browser. There is nothing to install or build.

## Updating CSS or JavaScript

Pages load these files with a version number, such as `style.css?v=2`. Raise the number in every page that uses a file whenever that file changes, so browsers don't mix old and new versions.

## License

[MIT](LICENSE), except for the word lists in `daily-word-guess-words.js`. They come from [SCOWL](http://wordlist.aspell.net/), and that file includes its license.
