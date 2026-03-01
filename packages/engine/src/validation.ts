import { GameState, Player, PlayerAction, ValidationResult, GamePhase } from '@poker/types';

/** Validates a proposed action against the current game state. Pure — no side effects. */
export function validateAction(
  gameState: GameState,
  playerId: string,
  action: PlayerAction,
  amount?: number
): ValidationResult {
  if (gameState.phase === GamePhase.WAITING || gameState.phase === GamePhase.SHOWDOWN) {
    return { valid: false, reason: 'No active hand in progress' };
  }

  if (gameState.currentTurn !== playerId) {
    return { valid: false, reason: 'It is not your turn to act' };
  }

  const player: Player | undefined = gameState.players.find((p) => p.id === playerId);
  if (!player) {
    return { valid: false, reason: 'Player not found at this table' };
  }
  if (!player.isActive) {
    return { valid: false, reason: 'Player is not seated' };
  }
  if (player.isFolded) {
    return { valid: false, reason: 'Player has already folded' };
  }
  if (player.isAllIn) {
    return { valid: false, reason: 'Player is already all-in and cannot act' };
  }

  // Amount the player still owes to match the current street bet
  const callAmount = gameState.currentBet - player.currentBet;

  switch (action) {
    case PlayerAction.FOLD:
      return { valid: true };

    case PlayerAction.CHECK:
      if (callAmount > 0) {
        return {
          valid: false,
          reason: `Cannot check — there is a bet of ${callAmount} to call`,
        };
      }
      return { valid: true };

    case PlayerAction.CALL:
      if (callAmount === 0) {
        return { valid: false, reason: 'Nothing to call — use check instead' };
      }
      if (player.chipStack === 0) {
        return { valid: false, reason: 'No chips remaining' };
      }
      // Calling with fewer chips than needed is effectively an all-in; allowed
      return { valid: true };

    case PlayerAction.RAISE: {
      if (amount === undefined || amount <= 0) {
        return { valid: false, reason: 'A positive raise amount is required' };
      }
      // `amount` = total chips going in this action (call + raise increment)
      const raiseIncrement = amount - callAmount;
      if (raiseIncrement < gameState.minBet) {
        return {
          valid: false,
          reason: `Raise must be at least ${gameState.minBet} above the call; received increment ${raiseIncrement}`,
        };
      }
      if (amount > player.chipStack) {
        return { valid: false, reason: 'Insufficient chips — use all-in instead' };
      }
      return { valid: true };
    }

    case PlayerAction.ALL_IN:
      if (player.chipStack === 0) {
        return { valid: false, reason: 'No chips remaining' };
      }
      return { valid: true };

    default:
      return { valid: false, reason: 'Unknown action type' };
  }
}
