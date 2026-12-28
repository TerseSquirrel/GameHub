// The rules files are plain scripts that the pages also load, so each one adds
// itself to globalThis.
import '../../tic-tac-toe-rules.js';

// Each game has:
//   start(starter)            the state of a new round
//   play(state, seat, move)   the next state, or null if the move isn't allowed
//   result(state)             null, or { winner } with a seat, or null for a draw
//   view(state, seat)         what that seat may see
export const games = {
    'tic-tac-toe': globalThis.TicTacToeRules,
};
