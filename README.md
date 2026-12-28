# Game Hub

A collection of simple games that run in your web browser.

Play it here: https://tersesquirrel.com/GameHub/

## Status

All the games on the index page are playable.

## How it works

- **Client-side.** Games run in the browser, with no accounts. Only playing online against someone else uses a server, described below.
- **Desktop and mobile.** Every game works on both, with layouts that fit the screen and support for touch as well as mouse and keyboard.
- **Static files.** The site is plain files hosted on GitHub Pages.
- **Native JavaScript, for now.** Games are written in plain HTML, CSS and JavaScript, with no frameworks and no build step. That may change if a game needs more.

## Running locally

Clone the repository and open `index.html` in a browser. There is nothing to install or build.

## Playing online

Two player and multiplayer games can be played against the computer, on one device, or online by sharing a link or code. A few leave out a way of playing that doesn't suit them. Online games go through a small service in `server/`, which runs on Cloudflare Workers. Each game gets its own room (a Durable Object) that keeps the state, checks every move, and sends each player only what they may see. A room is deleted when a player leaves a two player game or everyone leaves a multiplayer one, or after a week without use.

- `<game>-rules.js` holds a game's rules. The page and the service both use it, so deploy the service whenever one changes.
- `versus.js` runs the parts every two player game shares: opponents, turns, scores and saving.
- `party.js` does the same for games with more players, where the host starts each round and people can join or leave.
- `online.js` connects a page to its room.
- `sound.js` makes the sounds, for a player's turn, the end of a game and whatever else each game adds.
- `dictionary.js` has the words allowed in Crossword Tiles and Word Grid. The service uses it too.
- To try it locally, run `npx wrangler dev` in `server/`, serve this folder on another port, such as with `python -m http.server 8000`, and open http://localhost:8000. Pages on `localhost` use the local service.
- To deploy the service, run `npx wrangler deploy` in `server/`.

## Updating CSS or JavaScript

Pages load these files with a version number, such as `style.css?v=2`. Raise the number in every page that uses a file whenever that file changes, so browsers don't mix old and new versions.

## License

[MIT](LICENSE), except for the word lists in `daily-word-guess-words.js` and `dictionary.js`. They come from [SCOWL](http://wordlist.aspell.net/), and each file includes its license.
