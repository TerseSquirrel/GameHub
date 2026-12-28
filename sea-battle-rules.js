// The rules of Sea Battle, used by both the page and the online rooms.
// Players are numbered by seat, 0 and 1. Both place their ships at the same
// time, then take turns to fire one shot.
//
// Squares are numbered across from the top left. A placed ship is [square,
// isDown], where square is its top or left end. A fleet has one for each of
// SHIPS, in the same order.
globalThis.SeaBattleRules = (() => {
    'use strict';

    const SIZE = 10;
    const SHIPS = [
        { name: 'Carrier', size: 5 },
        { name: 'Cruiser', size: 4 },
        { name: 'Frigate', size: 3 },
        { name: 'Submarine', size: 3 },
        { name: 'Patrol Boat', size: 2 },
    ];

    const isSquare = (value) => Number.isInteger(value) && value >= 0 && value < SIZE * SIZE;

    // ----- Ships -----

    // The squares a ship covers, or null if it doesn't fit there.
    function squaresOf(index, [square, isDown]) {
        const { size } = SHIPS[index];
        const end = (isDown ? Math.floor(square / SIZE) : square % SIZE) + size;
        return end > SIZE ? null
            : Array.from({ length: size }, (_, i) => square + i * (isDown ? SIZE : 1));
    }

    const isPlacedShip = (ship) => Array.isArray(ship) && ship.length === 2
        && isSquare(ship[0]) && typeof ship[1] === 'boolean';

    // Ships may touch but not overlap.
    function isFleet(fleet) {
        if (!Array.isArray(fleet) || fleet.length !== SHIPS.length
            || !Array.from(fleet).every(isPlacedShip)) {
            return false;
        }
        const squares = fleet.map((ship, index) => squaresOf(index, ship));
        return squares.every(Boolean)
            && new Set(squares.flat()).size === squares.flat().length;
    }

    // Which ship is on a square, or -1.
    const shipAt = (fleet, square) => fleet.findIndex(
        (ship, index) => squaresOf(index, ship).includes(square),
    );

    const isSunk = (fleet, index, shots) => squaresOf(index, fleet[index])
        .every((square) => shots.includes(square));

    // ----- Rules -----

    function start(starter) {
        return {
            starter,
            turn: starter,
            ready: [false, false],
            fleets: [null, null],
            // The squares each seat has fired at, in order.
            shots: [[], []],
        };
    }

    const isPlacing = ({ ready }) => !ready[0] || !ready[1];

    // Works on views too.
    const canAct = (state, seat) => (isPlacing(state) ? !state.ready[seat] : state.turn === seat);

    const replace = (list, seat, value) => list.map((old, i) => (i === seat ? value : old));

    // A move is a whole fleet while placing, and then a square to fire at.
    // Returns the next state, or null if the move isn't allowed.
    function play(state, seat, move) {
        if ((seat !== 0 && seat !== 1) || !canAct(state, seat) || result(state)) {
            return null;
        }
        if (isPlacing(state)) {
            return !isFleet(move) ? null : {
                ...state,
                ready: replace(state.ready, seat, true),
                fleets: replace(state.fleets, seat, move.map(([square, isDown]) => [square, isDown])),
            };
        }
        if (!isSquare(move) || state.shots[seat].includes(move)) {
            return null;
        }
        return {
            ...state,
            turn: 1 - seat,
            shots: replace(state.shots, seat, [...state.shots[seat], move]),
        };
    }

    function result(state) {
        if (isPlacing(state)) {
            return null;
        }
        const loser = state.fleets.findIndex((fleet, seat) => SHIPS.every(
            (_, index) => isSunk(fleet, index, state.shots[1 - seat]),
        ));
        return loser < 0 ? null : { winner: 1 - loser, reason: 'The whole fleet is sunk.' };
    }

    // What a seat is allowed to see: its own fleet, what every shot did, and
    // the ships that have been sunk. Each list is in seat order.
    //
    //   ready   who has placed their ships
    //   fleets  null if that fleet is hidden
    //   shots   what each seat fired: [{ square, isHit }]
    //   sunk    what each seat has lost: [{ index, ship }], ship being placed
    //           as in a fleet
    function view(state, seat, isOver) {
        const { starter, turn, ready, fleets, shots } = state;
        return {
            starter,
            turn,
            ready,
            fleets: fleets.map((fleet, owner) => (isOver || owner === seat ? fleet : null)),
            shots: shots.map((squares, shooter) => squares.map((square) => (
                { square, isHit: shipAt(fleets[1 - shooter], square) >= 0 }))),
            sunk: fleets.map((fleet, owner) => (isPlacing(state) ? []
                : fleet.map((ship, index) => ({ index, ship }))
                    .filter(({ index }) => isSunk(fleet, index, shots[1 - owner])))),
        };
    }

    return {
        start, result, play, view, canAct,
        SIZE, SHIPS, isSquare, isPlacing, isFleet, squaresOf, shipAt,
    };
})();
