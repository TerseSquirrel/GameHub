// The rules files are plain scripts that the pages also load, so each one adds
// itself to globalThis.
import '../../dictionary.js';
import '../../backgammon-rules.js';
import '../../checkers-rules.js';
import '../../chess-rules.js';
import '../../corner-blocks-rules.js';
import '../../crazy-eights-rules.js';
import '../../crossword-tiles-rules.js';
import '../../dominoes-rules.js';
import '../../four-in-a-row-rules.js';
import '../../go-rules.js';
import '../../liars-dice-rules.js';
import '../../light-trails-rules.js';
import '../../path-tiles-rules.js';
import '../../poker-rules.js';
import '../../reversi-rules.js';
import '../../sea-battle-rules.js';
import '../../snake-arena-rules.js';
import '../../tic-tac-toe-rules.js';
import '../../trios-rules.js';
import '../../word-grid-rules.js';
import '../../word-spies-rules.js';
import '../../yacht-dice-rules.js';

// Players are numbered by seat, from 0. States are plain JSON and are never
// changed in place. Each two player game has:
//
//   start(starter, options)   the state of a new round. options come from the page
//                             of whoever made the room, so check them, and may be
//                             missing. { variant } is the value of its #variant.
//   play(state, seat, move)   the next state, or null if the move isn't allowed.
//                             move can be anything a cheat might send. Dice and
//                             other chance belong here, so the room rolls them.
//   result(state)             null, or { winner, reason, points } when it is over.
//                             winner is a seat, or null for a draw. reason is
//                             optional text, such as 'By checkmate.' points is
//                             what a win adds to the score, or 1 if left out.
//   view(state, seat, isOver) what that seat may see. Leave out any secrets,
//                             unless isOver, which is also set by resigning.
//   canAct(state, seat)       optional. Whether that seat may move now. Without
//                             it, only the seat in state.turn can. It also has to
//                             work on views.
//
// Multiplayer games are the same, except for these:
//
//   seats                     { min, max } players
//   start(starter, count, options)
//                             count is how many are playing. options are the same,
//                             but come from the host.
//   result(state)             null, or { winners, reason }. winners is a list of
//                             seats, which can be empty.
//   drop(state, seat)         the state after a player has left for good. The game
//                             must be able to go on without them.
//   tickMs, tick(state)       only for games that run by themselves. tick returns
//                             the next state, and is called every tickMs. The room
//                             doesn't save between ticks. play can be used at any
//                             time, and sets what the next tick will do.
export const games = {
    backgammon: globalThis.BackgammonRules,
    checkers: globalThis.CheckersRules,
    chess: globalThis.ChessRules,
    'corner-blocks': globalThis.CornerBlocksRules,
    'crazy-eights': globalThis.CrazyEightsRules,
    'crossword-tiles': globalThis.CrosswordTilesRules,
    dominoes: globalThis.DominoesRules,
    'four-in-a-row': globalThis.FourInARowRules,
    go: globalThis.GoRules,
    'liars-dice': globalThis.LiarsDiceRules,
    'light-trails': globalThis.LightTrailsRules,
    'path-tiles': globalThis.PathTilesRules,
    poker: globalThis.PokerRules,
    reversi: globalThis.ReversiRules,
    'sea-battle': globalThis.SeaBattleRules,
    'snake-arena': globalThis.SnakeArenaRules,
    'tic-tac-toe': globalThis.TicTacToeRules,
    trios: globalThis.TriosRules,
    'word-grid': globalThis.WordGridRules,
    'word-spies': globalThis.WordSpiesRules,
    'yacht-dice': globalThis.YachtDiceRules,
};
