import { Card, GamePhase, GameState, Player, PlayerAction, Blinds } from '@poker/types';
import { createDeck, dealCards } from './deck';
import { validateAction } from './validation';
import { getNextActivePlayerSeat, getNextNonFoldedSeat, getNonFoldedPlayers } from './utils';
import { calculateSidePots } from './sidepots';

// ─── initializeGame ──────────────────────────────────────────────────────────

/**
 * Sets up a fresh hand: creates + shuffles a deck, assigns dealer/blind seats,
 * deals 2 hole cards to every seated player, posts blinds, and sets the first
 * player to act.
 *
 * @param tableId      - ID of the table
 * @param seatedPlayers - Players currently occupying seats (isActive === true)
 * @param blinds       - Small and big blind amounts
 * @param handNumber   - Monotonically increasing hand counter
 * @param previousDealerSeat - Seat of the dealer from the previous hand; if
 *                      undefined a random dealer is chosen.
 * @returns { gameState, deck } — the initial state and the remaining deck (after dealing).
 */
export function initializeGame(
  tableId: string,
  seatedPlayers: Player[],
  blinds: Blinds,
  handNumber: number,
  previousDealerSeat?: number
): { gameState: GameState; deck: Card[] } {
  if (seatedPlayers.length < 2) {
    throw new Error('At least 2 players are required to start a hand');
  }

  // Determine dealer seat
  const activeSeatNumbers = seatedPlayers
    .filter((p) => p.isActive)
    .map((p) => p.seatNumber)
    .sort((a, b) => a - b);

  let dealerSeat: number;
  if (previousDealerSeat === undefined) {
    const idx = Math.floor(Math.random() * activeSeatNumbers.length);
    dealerSeat = activeSeatNumbers[idx];
  } else {
    const next = activeSeatNumbers.find((s) => s > previousDealerSeat);
    dealerSeat = next !== undefined ? next : activeSeatNumbers[0];
  }

  const isHeadsUp = activeSeatNumbers.length === 2;

  // In heads-up: dealer = SB; in 3+: SB is the player left of dealer
  const smallBlindSeat = isHeadsUp
    ? dealerSeat
    : (() => {
        const s = activeSeatNumbers.find((s) => s > dealerSeat);
        return s !== undefined ? s : activeSeatNumbers[0];
      })();

  const bigBlindSeat = (() => {
    const s = activeSeatNumbers.find((s) => s > smallBlindSeat);
    return s !== undefined ? s : activeSeatNumbers[0];
  })();

  // Reset every player for a new hand
  let players: Player[] = seatedPlayers.map((p) => ({
    ...p,
    isFolded: false,
    isAllIn: false,
    cards: undefined,
    currentBet: 0,
    totalContribution: 0,
  }));

  // Deal hole cards
  let deck = createDeck();
  players = players.map((p) => {
    if (!p.isActive) return p;
    const { cards, remainingDeck } = dealCards(deck, 2);
    deck = remainingDeck;
    return { ...p, cards };
  });

  // Post blinds
  players = players.map((p) => {
    if (p.seatNumber === smallBlindSeat) {
      const sbAmount = Math.min(blinds.small, p.chipStack);
      return {
        ...p,
        chipStack: p.chipStack - sbAmount,
        currentBet: sbAmount,
        totalContribution: sbAmount,
        isAllIn: p.chipStack - sbAmount === 0,
      };
    }
    if (p.seatNumber === bigBlindSeat) {
      const bbAmount = Math.min(blinds.big, p.chipStack);
      return {
        ...p,
        chipStack: p.chipStack - bbAmount,
        currentBet: bbAmount,
        totalContribution: bbAmount,
        isAllIn: p.chipStack - bbAmount === 0,
      };
    }
    return p;
  });

  const pot = players.reduce((s, p) => s + p.totalContribution, 0);

  // Pre-flop: action starts at UTG (player after BB), wraps around to BB last
  // Heads-up pre-flop: dealer (SB) acts first, BB acts last
  const firstToActSeat = isHeadsUp
    ? dealerSeat
    : (() => {
        const s = activeSeatNumbers.find((s) => s > bigBlindSeat);
        return s !== undefined ? s : activeSeatNumbers[0];
      })();

  const firstToActPlayer = players.find((p) => p.seatNumber === firstToActSeat)!;

  // Build the ordered list of players who need to act this street.
  // Pre-flop starts from UTG (or dealer in HU) and goes clockwise back to BB.
  const playersToAct = buildPlayersToAct(players, firstToActSeat);

  const gameState: GameState = {
    tableId,
    phase: GamePhase.PREFLOP,
    players,
    pot,
    sidePots: [],
    communityCards: [],
    currentTurn: firstToActPlayer.id,
    dealerSeat,
    smallBlindSeat,
    bigBlindSeat,
    lastAction: undefined,
    minBet: blinds.big,
    currentBet: blinds.big,
    handNumber,
    bigBlind: blinds.big,
    playersToAct,
  };

  return { gameState, deck };
}

// ─── processAction ───────────────────────────────────────────────────────────

/**
 * Validates and applies a player action, returning the new game state.
 * Does NOT advance the phase — call advancePhase separately when
 * isBettingRoundComplete(state) is true.
 */
export function processAction(
  gameState: GameState,
  playerId: string,
  action: PlayerAction,
  amount?: number
): GameState {
  const validation = validateAction(gameState, playerId, action, amount);
  if (!validation.valid) {
    throw new Error(`Invalid action: ${validation.reason}`);
  }

  const playerIndex = gameState.players.findIndex((p) => p.id === playerId);
  const player = gameState.players[playerIndex];

  // Amount of chips the player still owes to match the street's current bet
  const callAmount = Math.max(gameState.currentBet - player.currentBet, 0);

  let updatedPlayer: Player;
  let newCurrentBet = gameState.currentBet;
  let newMinBet = gameState.minBet;
  let chipsAdded = 0;

  switch (action) {
    case PlayerAction.FOLD: {
      updatedPlayer = { ...player, isFolded: true };
      break;
    }

    case PlayerAction.CHECK: {
      updatedPlayer = { ...player };
      break;
    }

    case PlayerAction.CALL: {
      const actualCall = Math.min(callAmount, player.chipStack);
      chipsAdded = actualCall;
      const goesAllIn = actualCall === player.chipStack && actualCall < callAmount;
      updatedPlayer = {
        ...player,
        chipStack: player.chipStack - actualCall,
        currentBet: player.currentBet + actualCall,
        totalContribution: player.totalContribution + actualCall,
        isAllIn: goesAllIn || player.chipStack - actualCall === 0,
      };
      break;
    }

    case PlayerAction.RAISE: {
      // amount = total chips going into the pot this action
      const chips = amount!;
      const raiseIncrement = chips - callAmount;
      chipsAdded = chips;
      updatedPlayer = {
        ...player,
        chipStack: player.chipStack - chips,
        currentBet: player.currentBet + chips,
        totalContribution: player.totalContribution + chips,
        isAllIn: player.chipStack - chips === 0,
      };
      newCurrentBet = player.currentBet + chips;
      newMinBet = raiseIncrement; // next raise must be at least this large
      break;
    }

    case PlayerAction.ALL_IN: {
      const allInAmount = player.chipStack;
      chipsAdded = allInAmount;
      const newPlayerBet = player.currentBet + allInAmount;
      const isRaise = newPlayerBet > gameState.currentBet;
      if (isRaise) {
        const increment = newPlayerBet - gameState.currentBet;
        newCurrentBet = newPlayerBet;
        newMinBet = Math.max(gameState.minBet, increment);
      }
      updatedPlayer = {
        ...player,
        chipStack: 0,
        currentBet: newPlayerBet,
        totalContribution: player.totalContribution + allInAmount,
        isAllIn: true,
      };
      break;
    }

    default:
      throw new Error(`Unknown action: ${action as string}`);
  }

  const updatedPlayers = gameState.players.map((p, i) => (i === playerIndex ? updatedPlayer : p));
  const newPot = gameState.pot + chipsAdded;

  // Update playersToAct:
  // - Always remove the acting player.
  // - If this was a raise/all-in that increased currentBet, re-add all other
  //   active players who haven't matched the new bet.
  const wasAggressive =
    (action === PlayerAction.RAISE || action === PlayerAction.ALL_IN) &&
    newCurrentBet > gameState.currentBet;

  let newPlayersToAct = gameState.playersToAct.filter((id) => id !== playerId);

  if (wasAggressive) {
    // Everyone else who can still act gets another turn
    const othersToAct = updatedPlayers
      .filter(
        (p) =>
          p.id !== playerId &&
          p.isActive &&
          !p.isFolded &&
          !p.isAllIn &&
          p.currentBet < newCurrentBet
      )
      .map((p) => p.id);
    // Merge: keep existing entries then add any not already present
    const existing = new Set(newPlayersToAct);
    for (const id of othersToAct) {
      if (!existing.has(id)) {
        newPlayersToAct.push(id);
        existing.add(id);
      }
    }
  }

  // Determine next player to act
  const nextSeat = getNextActivePlayerSeat(updatedPlayers, player.seatNumber);
  const nextPlayer = nextSeat !== -1 ? updatedPlayers.find((p) => p.seatNumber === nextSeat) : null;
  const nextTurn = nextPlayer?.id ?? '';

  const sidePots = calculateSidePots(updatedPlayers);

  return {
    ...gameState,
    players: updatedPlayers,
    pot: newPot,
    sidePots,
    currentTurn: nextTurn,
    currentBet: newCurrentBet,
    minBet: newMinBet,
    lastAction: action,
    playersToAct: newPlayersToAct,
  };
}

// ─── advancePhase ─────────────────────────────────────────────────────────────

/**
 * Advances the game to the next phase (PREFLOP→FLOP→TURN→RIVER→SHOWDOWN),
 * dealing community cards as required.
 * Should only be called when isBettingRoundComplete(gameState) is true.
 */
export function advancePhase(
  gameState: GameState,
  deck: Card[]
): { gameState: GameState; deck: Card[] } {
  const nextPhase = getNextPhase(gameState.phase);

  let newCommunityCards = [...gameState.communityCards];
  let remainingDeck = [...deck];

  switch (nextPhase) {
    case GamePhase.FLOP: {
      const { cards, remainingDeck: rd } = dealCards(remainingDeck, 3);
      newCommunityCards = [...newCommunityCards, ...cards];
      remainingDeck = rd;
      break;
    }
    case GamePhase.TURN:
    case GamePhase.RIVER: {
      const { cards, remainingDeck: rd } = dealCards(remainingDeck, 1);
      newCommunityCards = [...newCommunityCards, ...cards];
      remainingDeck = rd;
      break;
    }
    case GamePhase.SHOWDOWN:
      // No more cards dealt; pots resolved by caller
      break;
    default:
      break;
  }

  // Reset per-street bet tracking
  const resetPlayers = gameState.players.map((p) => ({ ...p, currentBet: 0 }));

  // Post-flop: first active player left of dealer acts first
  const firstSeat = getNextNonFoldedSeat(resetPlayers, gameState.dealerSeat);
  // Skip all-in players for playersToAct, but keep them in the seat traversal
  const firstActiveSeat = getNextActivePlayerSeat(resetPlayers, gameState.dealerSeat);

  const firstPlayer = firstActiveSeat !== -1
    ? resetPlayers.find((p) => p.seatNumber === firstActiveSeat)
    : null;

  const playersToAct =
    nextPhase === GamePhase.SHOWDOWN
      ? []
      : buildPlayersToAct(resetPlayers, firstActiveSeat !== -1 ? firstActiveSeat : firstSeat);

  const newGameState: GameState = {
    ...gameState,
    phase: nextPhase,
    players: resetPlayers,
    communityCards: newCommunityCards,
    currentTurn: firstPlayer?.id ?? '',
    currentBet: 0,
    minBet: gameState.bigBlind,
    sidePots: calculateSidePots(resetPlayers),
    playersToAct,
  };

  return { gameState: newGameState, deck: remainingDeck };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getNextPhase(current: GamePhase): GamePhase {
  const order: GamePhase[] = [
    GamePhase.PREFLOP,
    GamePhase.FLOP,
    GamePhase.TURN,
    GamePhase.RIVER,
    GamePhase.SHOWDOWN,
  ];
  const idx = order.indexOf(current);
  if (idx === -1 || idx === order.length - 1) return GamePhase.SHOWDOWN;
  return order[idx + 1];
}

/**
 * Builds the ordered list of player IDs who still need to act in this street,
 * starting from `firstSeat` and going clockwise. Only includes active (not
 * folded, not all-in) players.
 */
function buildPlayersToAct(players: Player[], firstSeat: number): string[] {
  const eligible = players.filter((p) => p.isActive && !p.isFolded && !p.isAllIn);
  if (eligible.length === 0) return [];

  const sorted = [...eligible].sort((a, b) => a.seatNumber - b.seatNumber);

  // Rotate so that firstSeat is at the front
  const startIdx = sorted.findIndex((p) => p.seatNumber >= firstSeat);
  const rotated =
    startIdx === -1
      ? sorted
      : [...sorted.slice(startIdx), ...sorted.slice(0, startIdx)];

  return rotated.map((p) => p.id);
}
