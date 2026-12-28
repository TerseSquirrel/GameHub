// The computer player for Crossword Tiles. crossword-tiles.js runs this in a
// worker, so thinking doesn't freeze the page. Where a worker isn't allowed, the
// page loads it as an ordinary script.
//
// The versions below have to be raised along with those in crossword-tiles.html,
// and the version of this file is in crossword-tiles.js.
if (typeof importScripts === 'function') {
    importScripts('dictionary.js?v=1', 'crossword-tiles-rules.js?v=1');
}

globalThis.CrosswordTilesComputer = (() => {
    'use strict';

    const Rules = globalThis.CrosswordTilesRules;
    const {
        SIZE, SQUARES, CENTER, EMPTY, BLANK, RACK_SIZE, FULL_RACK_BONUS,
        bonusOf, rowOf, valueOf, rackValue, takeFrom,
    } = Rules;

    // Racks with several blanks have a huge number of plays, so it stops here
    // with the best so far.
    const LONGEST_MS = 1000;
    const CODE_A = 97;
    const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

    // The words the easy computer knows.
    const EASY_WORDS = `
        ad ah am an as at ax be by do go he hi if in is it me my no of oh on or ox so to up us we
        act add age ago aid aim air all and ant any ape arm art ask ate bad bag bat bed bee beg bet big
        bin bit bow box boy bug bun bus but buy cab can cap car cat cow cry cub cup cut dad day den did
        dig dim dip dog dot dry due ear eat egg ego elf end era eve eye fan far fat fed fee few fig fin
        fit fix flu fly fog for fox fun fur gap gas get got gum guy had ham has hat hay hen her hid him
        hip his hit hop hot how hug hut ice ill ink inn its jam jar jet job jog joy jug key kid kit lab
        lap law lay led leg let lid lie lip lit log lot low mad man map mat may men met mix mob mom mop
        mud mug nap net new nod nor not now nut oak odd off oil old one our out owl own pad pan pat paw
        pay pea pen pet pie pig pin pit pop pot put rag ran rat raw red rib rid rim rip rob rod row rub
        rug run sad sat saw say sea see set sew she shy sit six ski sky son spy sum sun tag tan tap tax
        tea ten the tie tin tip toe ton too top toy try tub two use van vet war was wax way web wet who
        why wig win wit yes yet you zip zoo
        able acid also area army away baby back bake ball band bank barn base bath bean bear beat been
        bell belt bend best bike bird bite blue boat body bold bone book boot born both bowl burn bush
        busy cake call calm camp card care cart case cave city clap clay club coal coat code coin cold
        come cook cool cope corn cost crab crop dark data date dawn deal dear deep deer desk dice dirt
        dish dive done door down draw drop drum duck dust each earn east easy edge else even ever exit
        face fact fade fail fair fall farm fast fear feed feel feet file fill film find fine fire fish
        five flag flat flow foam fold food foot fork form four free frog from fuel full game gate gift
        girl give glad glue goal goat gold golf gone good gray grow hair half hall hand hang hard have
        head hear heat help here hero hide high hill hold hole home hope horn hour huge hunt idea inch
        iron item jail join joke jump just keep kick kind king kite knee know lady lake lamp land last
        late lawn lead leaf left less life lift like line lion list live long look lost loud love luck
        made mail main make many mark meal mean meat meet melt menu milk mind mine miss moon more most
        move much name near neck need nest news next nice nine none noon nose note once only open oven
        over pack page pain pair park part past path pick pile pine pink pipe plan play plot plus poem
        pond pool poor post pull pure push quit race rain read real rent rest rice rich ride ring rise
        road rock roof room rope rose rule safe sail salt same sand save seat seed seen self sell send
        ship shoe shop show sick side sign silk sing sink size skin slow snow soap soft soil some song
        soon sort soup spin spot star stay step stop such suit sure swim tail take talk tall tape team
        tell tent term test than that them then they thin this tide time tiny tire told tone took tool
        town tree trip true tune turn type unit upon used user vase very view vote wait walk wall want
        warm wash wave weak wear week well went were west what when wide wife wild wind wing wire wise
        wish with wood wool word work worm yard yarn year zero zone
        about above again apple beach black board bread bring brown chair child clean clock cloud dance
        dream drink earth eight field first floor fruit glass grape grass great green happy heart horse
        house juice large laugh lemon light lunch money month mouse mouth music night ocean paint paper
        party phone piano plant plate queen quick quiet river robot round seven sheep sleep small smile
        snake sound spoon stone storm sugar table tiger today toast train truck uncle under water whale
        wheel white woman world young zebra`;

    // ----- Words -----
    // A tree with a branch for each next letter, held in arrays. Branches of the
    // same node are linked through sibling, and 0 is the root and the end of a
    // list.

    function plant(words) {
        const size = words.reduce((sum, word) => sum + word.length, 1);
        const letter = new Uint8Array(size);
        const child = new Int32Array(size);
        const sibling = new Int32Array(size);
        const isWord = new Uint8Array(size);
        let nodes = 1;
        // The nodes of the last word, since words in order share their beginnings.
        const path = [0];
        let last = '';
        for (const word of words) {
            let depth = 0;
            while (depth < last.length && last[depth] === word[depth]) {
                depth++;
            }
            path.length = depth + 1;
            for (; depth < word.length; depth++) {
                const node = nodes++;
                letter[node] = word.charCodeAt(depth) - CODE_A;
                // The newest branch goes first.
                sibling[node] = child[path[depth]];
                child[path[depth]] = node;
                path.push(node);
            }
            isWord[path[depth]] = 1;
            last = word;
        }
        return { letter, child, sibling, isWord, has: null };
    }

    function step(tree, node, code) {
        let next = tree.child[node];
        while (next && tree.letter[next] !== code) {
            next = tree.sibling[next];
        }
        return next;
    }

    const trees = {};

    function treeFor(level) {
        if (!trees[level]) {
            const easy = EASY_WORDS.trim().split(/\s+/).sort();
            const known = new Set(easy);
            trees[level] = level === 'easy' ? { ...plant(easy), has: (word) => known.has(word) }
                : { ...plant(globalThis.Dictionary.all()), has: globalThis.Dictionary.has };
        }
        return trees[level];
    }

    // ----- Finding plays -----

    const lineSquares = (line, isDown) => Array.from({ length: SIZE },
        (_, i) => (isDown ? i * SIZE + line : line * SIZE + i));

    // For an empty square, the word it would make the other way:
    // { allows, sum }, or null if it wouldn't make one.
    function findCrossing(board, square, across, tree) {
        const read = (direction) => {
            let text = '';
            let at = square + direction * across;
            while (at >= 0 && at < SQUARES && board[at] !== EMPTY
                && (across === SIZE || rowOf(at) === rowOf(square))) {
                text = direction < 0 ? board[at] + text : text + board[at];
                at += direction * across;
            }
            return text;
        };
        const before = read(-1);
        const after = read(1);
        if (!before && !after) {
            return null;
        }
        const allows = [...LETTERS].map(
            (letter) => tree.has(`${before}${letter}${after}`.toLowerCase()));
        return { allows, sum: rackValue(before + after) };
    }

    // Calls onPlay(tiles, score, rackLeft) for every play there is. tiles is only
    // good until it returns.
    function findPlays(board, rack, tree, onPlay, shouldStop = () => false) {
        const counts = Array(27).fill(0);
        for (const tile of rack) {
            counts[tile === BLANK ? 26 : tile.charCodeAt(0) - CODE_A]++;
        }
        const isFirst = board[CENTER] === EMPTY;
        for (let line = 0; line < SIZE * 2 && !shouldStop(); line++) {
            searchLine(lineSquares(line % SIZE, line >= SIZE), line >= SIZE ? 1 : SIZE);
        }

        function searchLine(squares, across) {
            const cells = squares.map((square) => board[square]);
            const crossings = squares.map((square, i) => (
                cells[i] === EMPTY ? findCrossing(board, square, across, tree) : null));
            // Every play covers one of these, and is found from its first.
            const isAnchor = squares.map((square, i) => cells[i] === EMPTY && (isFirst
                ? square === CENTER : Boolean(crossings[i]
                    || (cells[i - 1] ?? EMPTY) !== EMPTY || (cells[i + 1] ?? EMPTY) !== EMPTY)));
            // The word so far, as it would be on the board.
            const word = [];
            let laid = 0;

            isAnchor.forEach((is, anchor) => {
                if (!is || shouldStop()) {
                    return;
                }
                if (anchor > 0 && cells[anchor - 1] !== EMPTY) {
                    let first = anchor;
                    while (first > 0 && cells[first - 1] !== EMPTY) {
                        first--;
                    }
                    word.push(...cells.slice(first, anchor));
                    const node = word.reduce((at, tile) => (at === null ? null
                        : step(tree, at, tile.toLowerCase().charCodeAt(0) - CODE_A) || null), 0);
                    if (node !== null) {
                        goOn(anchor, node, anchor);
                    }
                    word.length = 0;
                } else {
                    let room = 0;
                    while (anchor - room > 0 && !isAnchor[anchor - room - 1]
                        && cells[anchor - room - 1] === EMPTY) {
                        room++;
                    }
                    goBack(anchor, 0, room);
                }
            });

            // Tries each tile that can follow node, as a letter and then a blank.
            function eachTile(node, allows, then) {
                for (let next = tree.child[node]; next; next = tree.sibling[next]) {
                    const code = tree.letter[next];
                    for (const kind of allows && !allows[code] ? [] : [code, 26]) {
                        if (counts[kind] > 0) {
                            counts[kind]--;
                            laid++;
                            word.push(kind === 26 ? LETTERS[code].toUpperCase() : LETTERS[code]);
                            then(next);
                            word.pop();
                            laid--;
                            counts[kind]++;
                        }
                    }
                }
            }

            // Makes every beginning that fits before an anchor.
            function goBack(anchor, node, room) {
                goOn(anchor, node, anchor);
                if (room > 0) {
                    eachTile(node, null, (next) => goBack(anchor, next, room - 1));
                }
            }

            // Carries the word on from square i, which has to go past the anchor.
            function goOn(i, node, anchor) {
                const cell = cells[i] ?? EMPTY;
                if (cell === EMPTY && i > anchor && tree.isWord[node] && word.length > 1) {
                    report(i);
                }
                if (i >= SIZE) {
                    return;
                }
                if (cell === EMPTY) {
                    eachTile(node, crossings[i]?.allows, (next) => goOn(i + 1, next, anchor));
                } else {
                    const next = step(tree, node, cell.toLowerCase().charCodeAt(0) - CODE_A);
                    if (next) {
                        word.push(cell);
                        goOn(i + 1, next, anchor);
                        word.pop();
                    }
                }
            }

            function report(end) {
                const tiles = [];
                let sum = 0;
                let times = 1;
                let crossed = 0;
                word.forEach((tile, n) => {
                    const i = end - word.length + n;
                    let value = valueOf(tile);
                    if (cells[i] === EMPTY) {
                        const bonus = bonusOf[squares[i]];
                        const by = Number(bonus[0]);
                        const wordTimes = bonus[1] === 'w' ? by : 1;
                        value *= bonus[1] === 'l' ? by : 1;
                        times *= wordTimes;
                        crossed += crossings[i] ? (crossings[i].sum + value) * wordTimes : 0;
                        tiles.push([squares[i], tile]);
                    }
                    sum += value;
                });
                // One tile alone is found both ways, but is only one play.
                if (tiles.length === 1 && across === 1
                    && crossings[squares.indexOf(tiles[0][0])]) {
                    return;
                }
                onPlay(tiles, sum * times + crossed + (laid === RACK_SIZE ? FULL_RACK_BONUS : 0));
            }
        }
    }

    // ----- Choosing -----

    const tilesUsed = (tiles) => tiles.map(([, tile]) => (tile < 'a' ? BLANK : tile));
    const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

    // How good the tiles kept are for later turns.
    function rateLeft(rack, isBagEmpty) {
        if (isBagEmpty) {
            // They only count against you now.
            return rack ? -2 * rackValue(rack) : 15;
        }
        const seen = new Set(rack);
        const vowels = [...rack].filter((tile) => 'aeiou'.includes(tile)).length;
        const others = [...rack].filter((tile) => !'aeiou?'.includes(tile)).length;
        const repeats = [...rack].filter((tile) => tile !== BLANK).length - seen.size + seen.has(BLANK);
        return 22 * [...rack].filter((tile) => tile === BLANK).length
            + (seen.has('s') ? 6 : 0) - (seen.has('q') && !seen.has('u') ? 8 : 0)
            - (seen.has('v') ? 3 : 0) - 3 * repeats - 2 * Math.max(0, Math.abs(vowels - others) - 1);
    }

    // With no word to play. Keeps the easiest tiles.
    function swapOrPass({ bagCount }, rack, most) {
        const unwanted = [...rack].filter((tile) => tile !== BLANK)
            .sort((a, b) => valueOf(b) - valueOf(a)).slice(0, Math.min(most, bagCount));
        return { swap: unwanted.join('') };
    }

    function chooseEasy(view, rack) {
        const plays = [];
        findPlays(view.board, rack, treeFor('easy'), (tiles, score) => {
            plays.push({ tiles: [...tiles], score });
        });
        if (!plays.length) {
            return swapOrPass(view, rack, 4);
        }
        // A middling play: the best of a few picked at random.
        const some = [pickOne(plays), pickOne(plays), pickOne(plays)];
        return { place: some.sort((a, b) => b.score - a.score)[0].tiles };
    }

    function chooseHard(view, rack) {
        const stopAt = performance.now() + LONGEST_MS;
        let best = null;
        findPlays(view.board, rack, treeFor('hard'), (tiles, score) => {
            // Tiles kept are worth 75 at the very most, so skip the hopeless.
            if (best && score + 75 < best.total) {
                return;
            }
            const total = score + rateLeft(takeFrom(rack, tilesUsed(tiles)), view.bagCount === 0);
            if (!best || total > best.total) {
                best = { tiles: [...tiles], total };
            }
        }, () => performance.now() > stopAt);
        return best ? { place: best.tiles } : swapOrPass(view, rack, RACK_SIZE);
    }

    // view is what the seat may see, so it only knows its own rack.
    function chooseMove(view, seat, level) {
        const rack = view.racks[seat];
        return level === 'easy' ? chooseEasy(view, rack) : chooseHard(view, rack);
    }

    if (typeof importScripts === 'function') {
        globalThis.addEventListener('message', ({ data: { id, view, seat, level } }) => {
            globalThis.postMessage({ id, move: chooseMove(view, seat, level) });
        });
    }

    return { chooseMove, findPlays, treeFor };
})();
