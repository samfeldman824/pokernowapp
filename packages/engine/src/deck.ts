import { Card, Suit, Rank } from '@poker/types';

const SUITS: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS: Rank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

/** Returns a freshly shuffled 52-card deck (Fisher-Yates). */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank });
    }
  }
  // Fisher-Yates in-place shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Deals `count` cards from the top of the deck, returning the cards and the remainder. */
export function dealCards(
  deck: Card[],
  count: number
): { cards: Card[]; remainingDeck: Card[] } {
  if (count < 0) {
    throw new Error('count must be non-negative');
  }
  if (count > deck.length) {
    throw new Error(`Cannot deal ${count} cards from a deck of ${deck.length}`);
  }
  return {
    cards: deck.slice(0, count),
    remainingDeck: deck.slice(count),
  };
}
