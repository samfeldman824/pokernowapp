import { GameState, Player } from '@poker/types';

/** Returns the player with the given ID, or undefined. */
export function getPlayerById(players: Player[], id: string): Player | undefined {
  return players.find((p) => p.id === id);
}

/**
 * Returns the seat number of the next active player clockwise from `currentSeat`
 * (wraps around). "Active" means: seated, not folded, not all-in.
 * Returns -1 if no such player exists.
 */
export function getNextActivePlayerSeat(players: Player[], currentSeat: number): number {
  return getNextSeat(players, currentSeat, (p) => p.isActive && !p.isFolded && !p.isAllIn);
}

/**
 * Returns the seat number of the next non-folded player clockwise from `currentSeat`.
 * Includes all-in players (they're still in the hand). Returns -1 if none found.
 */
export function getNextNonFoldedSeat(players: Player[], currentSeat: number): number {
  return getNextSeat(players, currentSeat, (p) => p.isActive && !p.isFolded);
}

/** Generic clockwise seat finder — applies a predicate and wraps around. */
export function getNextSeat(
  players: Player[],
  currentSeat: number,
  predicate: (p: Player) => boolean
): number {
  const seats = players
    .filter(predicate)
    .map((p) => p.seatNumber)
    .sort((a, b) => a - b);

  if (seats.length === 0) return -1;

  const next = seats.find((s) => s > currentSeat);
  return next !== undefined ? next : seats[0]; // wrap around
}

/** Returns all seated, non-folded, non-all-in players — those who can still make a decision. */
export function getActivePlayers(gameState: GameState): Player[] {
  return gameState.players.filter((p) => p.isActive && !p.isFolded && !p.isAllIn);
}

/** Returns all seated, non-folded players (includes all-in — they're still in the hand). */
export function getNonFoldedPlayers(gameState: GameState): Player[] {
  return gameState.players.filter((p) => p.isActive && !p.isFolded);
}

/** True when all players who need to act have done so (betting round over). */
export function isBettingRoundComplete(gameState: GameState): boolean {
  return gameState.playersToAct.length === 0;
}
