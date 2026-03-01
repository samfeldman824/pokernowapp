import { Hand } from 'pokersolver';
import { Card, Player, HandEvaluation, WinnerResult } from '@poker/types';

/** Converts our Card type to pokersolver notation, e.g. { rank:'10', suit:'hearts' } → 'Th' */
export function cardToPokerSolver(card: Card): string {
  const rank = card.rank === '10' ? 'T' : card.rank;
  const suit = card.suit[0]; // 'h' | 'd' | 'c' | 's'
  return `${rank}${suit}`;
}

/**
 * Evaluates the best 5-card hand from the given hole cards + community cards.
 * Requires at least 2 hole cards; community cards may be empty (pre-flop).
 */
export function evaluateHand(holeCards: Card[], communityCards: Card[]): HandEvaluation {
  if (holeCards.length < 2) {
    throw new Error('evaluateHand requires at least 2 hole cards');
  }
  const cards = [...holeCards, ...communityCards].map(cardToPokerSolver);
  const hand = Hand.solve(cards);
  return {
    rank: hand.rank,
    description: hand.name,
  };
}

/**
 * Determines the winner(s) among the given players using the community cards.
 * Returns all winners in the case of a tie (split pot).
 * Only considers non-folded players who have exactly 2 hole cards.
 */
export function determineWinner(players: Player[], communityCards: Card[]): WinnerResult {
  const eligible = players.filter((p) => !p.isFolded && p.cards && p.cards.length === 2);

  if (eligible.length === 0) {
    throw new Error('determineWinner: no eligible players (all folded or no cards)');
  }

  // Only one player left — no need to evaluate (won by default)
  if (eligible.length === 1) {
    return { winnerIds: [eligible[0].id], handDescriptions: {} };
  }

  const hands = eligible.map((player) => {
    const allCards = [...player.cards!, ...communityCards].map(cardToPokerSolver);
    return Hand.solve(allCards);
  });

  const winningHands = Hand.winners(hands);

  const handDescriptions: Record<string, string> = {};
  eligible.forEach((player, i) => {
    handDescriptions[player.id] = hands[i].name;
  });

  // Hand.winners returns the same object references — use indexOf to match them back
  const winnerIds = eligible
    .filter((_, i) => winningHands.some((w) => w === hands[i]))
    .map((p) => p.id);

  return { winnerIds, handDescriptions };
}
