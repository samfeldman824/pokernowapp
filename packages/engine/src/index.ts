// @poker/engine — public API

// Deck
export { createDeck, dealCards } from './deck';

// Hand evaluation
export { evaluateHand, determineWinner, cardToPokerSolver } from './evaluation';

// Validation
export { validateAction } from './validation';

// Side pots
export { calculateSidePots, resolvePots } from './sidepots';

// Game state machine
export { initializeGame, processAction, advancePhase } from './game';

// Utilities
export {
  getPlayerById,
  getActivePlayers,
  getNonFoldedPlayers,
  getNextActivePlayerSeat,
  getNextNonFoldedSeat,
  getNextSeat,
  isBettingRoundComplete,
} from './utils';
