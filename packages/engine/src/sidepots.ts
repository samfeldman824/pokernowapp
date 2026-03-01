import { Player, SidePot, GameState } from '@poker/types';
import { determineWinner } from './evaluation';

/**
 * Calculates side pots from players' total hand contributions.
 *
 * Algorithm: For each unique all-in threshold (sorted ascending), compute a pot
 * covering contributions up to that level from ALL players (including folded —
 * their chips stay in the pot). Only non-folded players at or above that level
 * are eligible to win. A final "overflow" pot above the highest all-in captures
 * any excess from non-all-in players.
 */
export function calculateSidePots(players: Player[]): SidePot[] {
  const active = players.filter((p) => p.isActive);
  const nonFolded = active.filter((p) => !p.isFolded);

  const allInLevels = [
    ...new Set(nonFolded.filter((p) => p.isAllIn).map((p) => p.totalContribution)),
  ].sort((a, b) => a - b);

  if (allInLevels.length === 0) {
    // No side pots — everyone who hasn't folded is eligible for the whole pot
    const total = active.reduce((sum, p) => sum + p.totalContribution, 0);
    const eligiblePlayerIds = nonFolded.map((p) => p.id);
    return [{ amount: total, eligiblePlayerIds }];
  }

  const pots: SidePot[] = [];
  let processedLevel = 0;

  for (const level of allInLevels) {
    const contribution = level - processedLevel;

    // Sum from ALL players (folded too — they already put chips in)
    const potAmount = active.reduce((sum, p) => {
      return sum + Math.min(Math.max(p.totalContribution - processedLevel, 0), contribution);
    }, 0);

    const eligiblePlayerIds = nonFolded
      .filter((p) => p.totalContribution >= level)
      .map((p) => p.id);

    if (potAmount > 0 && eligiblePlayerIds.length > 0) {
      pots.push({ amount: potAmount, eligiblePlayerIds });
    }

    processedLevel = level;
  }

  // Overflow pot: chips above the highest all-in level
  const overflowAmount = active.reduce((sum, p) => {
    return sum + Math.max(p.totalContribution - processedLevel, 0);
  }, 0);

  if (overflowAmount > 0) {
    const eligiblePlayerIds = nonFolded
      .filter((p) => p.totalContribution > processedLevel)
      .map((p) => p.id);
    if (eligiblePlayerIds.length > 0) {
      pots.push({ amount: overflowAmount, eligiblePlayerIds });
    }
  }

  return pots;
}

/**
 * Distributes all pots to the winner(s) at showdown.
 * Returns a new GameState with updated chip stacks (chips NOT reset here —
 * that happens in initializeGame for the next hand).
 * Odd chips from split pots go to the first winner in seat order.
 */
export function resolvePots(gameState: GameState): GameState {
  const sidePots = calculateSidePots(gameState.players);

  const winnings: Record<string, number> = {};
  for (const p of gameState.players) winnings[p.id] = 0;

  for (const pot of sidePots) {
    if (pot.amount === 0) continue;

    const eligiblePlayers = gameState.players.filter((p) =>
      pot.eligiblePlayerIds.includes(p.id)
    );

    if (eligiblePlayers.length === 0) continue;

    if (eligiblePlayers.length === 1) {
      winnings[eligiblePlayers[0].id] += pot.amount;
      continue;
    }

    const result = determineWinner(eligiblePlayers, gameState.communityCards);

    // Sort winners by seat so the odd-chip recipient is deterministic
    const sortedWinnerIds = result.winnerIds.sort((a, b) => {
      const seatA = gameState.players.find((p) => p.id === a)?.seatNumber ?? 0;
      const seatB = gameState.players.find((p) => p.id === b)?.seatNumber ?? 0;
      return seatA - seatB;
    });

    const perWinner = Math.floor(pot.amount / sortedWinnerIds.length);
    const remainder = pot.amount % sortedWinnerIds.length;

    for (const id of sortedWinnerIds) winnings[id] += perWinner;
    if (remainder > 0) winnings[sortedWinnerIds[0]] += remainder;
  }

  const updatedPlayers = gameState.players.map((p) => ({
    ...p,
    chipStack: p.chipStack + winnings[p.id],
  }));

  return { ...gameState, players: updatedPlayers };
}
