import { createDeck, dealCards } from '../deck';
import { Card } from '@poker/types';

describe('createDeck', () => {
  it('returns exactly 52 cards', () => {
    expect(createDeck()).toHaveLength(52);
  });

  it('contains all 4 suits × 13 ranks with no duplicates', () => {
    const deck = createDeck();
    const keys = deck.map((c) => `${c.rank}-${c.suit}`);
    const unique = new Set(keys);
    expect(unique.size).toBe(52);
  });

  it('contains every suit 13 times', () => {
    const deck = createDeck();
    for (const suit of ['hearts', 'diamonds', 'clubs', 'spades'] as const) {
      expect(deck.filter((c) => c.suit === suit)).toHaveLength(13);
    }
  });

  it('contains every rank 4 times', () => {
    const deck = createDeck();
    for (const rank of ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const) {
      expect(deck.filter((c) => c.rank === rank)).toHaveLength(4);
    }
  });

  it('produces different orderings (shuffle sanity check)', () => {
    const a = createDeck().map((c) => `${c.rank}-${c.suit}`).join(',');
    const b = createDeck().map((c) => `${c.rank}-${c.suit}`).join(',');
    // Astronomically unlikely to collide; if it does, the shuffle is broken
    expect(a).not.toBe(b);
  });
});

describe('dealCards', () => {
  let deck: Card[];

  beforeEach(() => {
    deck = createDeck();
  });

  it('deals the requested number of cards', () => {
    const { cards } = dealCards(deck, 5);
    expect(cards).toHaveLength(5);
  });

  it('removes dealt cards from the remaining deck', () => {
    const { cards, remainingDeck } = dealCards(deck, 5);
    expect(cards).toHaveLength(5);
    expect(remainingDeck).toHaveLength(47);
    expect(cards.length + remainingDeck.length).toBe(52);
  });

  it('dealt cards + remaining deck is the original deck (preserves all cards)', () => {
    const { cards, remainingDeck } = dealCards(deck, 7);
    const combined = [...cards, ...remainingDeck];
    const originalKeys = deck.map((c) => `${c.rank}-${c.suit}`).join(',');
    const combinedKeys = combined.map((c) => `${c.rank}-${c.suit}`).join(',');
    expect(combinedKeys).toBe(originalKeys);
  });

  it('deals 0 cards and returns the full deck unchanged', () => {
    const { cards, remainingDeck } = dealCards(deck, 0);
    expect(cards).toHaveLength(0);
    expect(remainingDeck).toHaveLength(52);
  });

  it('deals the entire deck at once', () => {
    const { cards, remainingDeck } = dealCards(deck, 52);
    expect(cards).toHaveLength(52);
    expect(remainingDeck).toHaveLength(0);
  });

  it('does not mutate the original deck', () => {
    const snapshot = deck.map((c) => `${c.rank}-${c.suit}`).join(',');
    dealCards(deck, 10);
    const afterSnapshot = deck.map((c) => `${c.rank}-${c.suit}`).join(',');
    expect(afterSnapshot).toBe(snapshot);
  });

  it('throws when count exceeds deck length', () => {
    expect(() => dealCards(deck, 53)).toThrow();
  });

  it('throws on negative count', () => {
    expect(() => dealCards(deck, -1)).toThrow();
  });
});
