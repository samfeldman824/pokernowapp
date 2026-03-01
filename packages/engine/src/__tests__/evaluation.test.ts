import { evaluateHand, determineWinner, cardToPokerSolver } from '../evaluation';
import { Card, Player } from '@poker/types';

// ─── helpers ─────────────────────────────────────────────────────────────────

function makePlayer(id: string, cards: Card[], isFolded = false): Player {
  return {
    id,
    displayName: id,
    seatNumber: 1,
    chipStack: 1000,
    isActive: true,
    isFolded,
    isAllIn: false,
    currentBet: 0,
    totalContribution: 0,
    cards,
  };
}

function card(rank: Card['rank'], suit: Card['suit']): Card {
  return { rank, suit };
}

// ─── cardToPokerSolver ───────────────────────────────────────────────────────

describe('cardToPokerSolver', () => {
  it('converts 10 to T', () => {
    expect(cardToPokerSolver(card('10', 'hearts'))).toBe('Th');
  });

  it('preserves face cards and number cards', () => {
    expect(cardToPokerSolver(card('A', 'spades'))).toBe('As');
    expect(cardToPokerSolver(card('K', 'diamonds'))).toBe('Kd');
    expect(cardToPokerSolver(card('2', 'clubs'))).toBe('2c');
  });

  it('maps all four suit initials correctly', () => {
    expect(cardToPokerSolver(card('5', 'hearts'))).toBe('5h');
    expect(cardToPokerSolver(card('5', 'diamonds'))).toBe('5d');
    expect(cardToPokerSolver(card('5', 'clubs'))).toBe('5c');
    expect(cardToPokerSolver(card('5', 'spades'))).toBe('5s');
  });
});

// ─── evaluateHand ─────────────────────────────────────────────────────────────

describe('evaluateHand', () => {
  it('identifies a royal flush (pokersolver calls it Straight Flush at rank 9)', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('K', 'hearts')],
      [card('Q', 'hearts'), card('J', 'hearts'), card('10', 'hearts'), card('2', 'clubs'), card('3', 'spades')]
    );
    // pokersolver does not distinguish royal flush from straight flush by name —
    // both are reported as "Straight Flush"
    expect(result.description).toMatch(/Straight Flush/i);
    expect(result.rank).toBe(9);
  });

  it('identifies a straight flush', () => {
    const result = evaluateHand(
      [card('9', 'spades'), card('8', 'spades')],
      [card('7', 'spades'), card('6', 'spades'), card('5', 'spades'), card('2', 'hearts'), card('3', 'clubs')]
    );
    expect(result.description).toMatch(/Straight Flush/i);
  });

  it('identifies four of a kind', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('A', 'diamonds')],
      [card('A', 'clubs'), card('A', 'spades'), card('K', 'hearts'), card('2', 'clubs'), card('3', 'spades')]
    );
    expect(result.description).toMatch(/Four of a Kind/i);
  });

  it('identifies a full house', () => {
    const result = evaluateHand(
      [card('K', 'hearts'), card('K', 'diamonds')],
      [card('K', 'clubs'), card('A', 'spades'), card('A', 'hearts'), card('2', 'clubs'), card('3', 'spades')]
    );
    expect(result.description).toMatch(/Full House/i);
  });

  it('identifies a flush', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('Q', 'hearts')],
      [card('9', 'hearts'), card('7', 'hearts'), card('3', 'hearts'), card('2', 'clubs'), card('K', 'spades')]
    );
    expect(result.description).toMatch(/Flush/i);
  });

  it('identifies a straight', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('2', 'clubs')],
      [card('3', 'diamonds'), card('4', 'spades'), card('5', 'hearts'), card('K', 'clubs'), card('Q', 'diamonds')]
    );
    expect(result.description).toMatch(/Straight/i);
  });

  it('identifies three of a kind', () => {
    const result = evaluateHand(
      [card('7', 'hearts'), card('7', 'diamonds')],
      [card('7', 'clubs'), card('A', 'spades'), card('K', 'hearts'), card('2', 'clubs'), card('3', 'spades')]
    );
    expect(result.description).toMatch(/Three of a Kind/i);
  });

  it('identifies two pair', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('K', 'diamonds')],
      [card('A', 'clubs'), card('K', 'spades'), card('2', 'hearts'), card('3', 'clubs'), card('4', 'spades')]
    );
    expect(result.description).toMatch(/Two Pair/i);
  });

  it('identifies a pair', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('A', 'diamonds')],
      [card('2', 'clubs'), card('5', 'spades'), card('9', 'hearts'), card('K', 'clubs'), card('Q', 'spades')]
    );
    expect(result.description).toMatch(/Pair/i);
  });

  it('identifies high card', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('K', 'diamonds')],
      [card('2', 'clubs'), card('5', 'spades'), card('9', 'hearts'), card('J', 'clubs'), card('3', 'spades')]
    );
    expect(result.description).toMatch(/High Card/i);
  });

  it('throws when fewer than 2 hole cards are provided', () => {
    expect(() =>
      evaluateHand([card('A', 'hearts')], [card('K', 'hearts'), card('Q', 'hearts'), card('J', 'hearts'), card('10', 'hearts')])
    ).toThrow();
  });

  it('returns a rank number between 1 and 9', () => {
    const result = evaluateHand(
      [card('A', 'hearts'), card('K', 'diamonds')],
      [card('2', 'clubs'), card('5', 'spades'), card('9', 'hearts'), card('J', 'clubs'), card('3', 'spades')]
    );
    expect(result.rank).toBeGreaterThanOrEqual(1);
    expect(result.rank).toBeLessThanOrEqual(9);
  });
});

// ─── determineWinner ─────────────────────────────────────────────────────────

describe('determineWinner', () => {
  const community: Card[] = [
    card('2', 'clubs'),
    card('7', 'hearts'),
    card('K', 'diamonds'),
    card('3', 'spades'),
    card('9', 'clubs'),
  ];

  it('returns the single winner when one player has the best hand', () => {
    // Player A has a pair of Aces, Player B has nothing special
    const playerA = makePlayer('A', [card('A', 'hearts'), card('A', 'diamonds')]);
    const playerB = makePlayer('B', [card('4', 'clubs'), card('5', 'spades')]);
    const result = determineWinner([playerA, playerB], community);
    expect(result.winnerIds).toEqual(['A']);
  });

  it('handles a tie — both players get the same board flush', () => {
    // Both players share the 5-card board as their best hand (suited board, both offsuit)
    const tiedCommunity: Card[] = [
      card('A', 'hearts'),
      card('K', 'hearts'),
      card('Q', 'hearts'),
      card('J', 'hearts'),
      card('10', 'hearts'),
    ];
    const playerA = makePlayer('A', [card('2', 'clubs'), card('3', 'diamonds')]);
    const playerB = makePlayer('B', [card('4', 'clubs'), card('5', 'spades')]);
    const result = determineWinner([playerA, playerB], tiedCommunity);
    expect(result.winnerIds).toHaveLength(2);
    expect(result.winnerIds).toContain('A');
    expect(result.winnerIds).toContain('B');
  });

  it('includes hand descriptions for all evaluated players', () => {
    const playerA = makePlayer('A', [card('A', 'hearts'), card('A', 'diamonds')]);
    const playerB = makePlayer('B', [card('4', 'clubs'), card('5', 'spades')]);
    const result = determineWinner([playerA, playerB], community);
    expect(result.handDescriptions['A']).toBeDefined();
    expect(result.handDescriptions['B']).toBeDefined();
  });

  it('ignores folded players', () => {
    const playerA = makePlayer('A', [card('A', 'hearts'), card('A', 'diamonds')], false);
    const playerB = makePlayer('B', [card('K', 'clubs'), card('K', 'spades')], true); // folded
    const result = determineWinner([playerA, playerB], community);
    expect(result.winnerIds).toEqual(['A']);
  });

  it('returns the single remaining player when all others folded', () => {
    const playerA = makePlayer('A', [card('2', 'clubs'), card('3', 'diamonds')], false);
    const playerB = makePlayer('B', [card('A', 'hearts'), card('A', 'spades')], true);
    const result = determineWinner([playerA, playerB], community);
    expect(result.winnerIds).toEqual(['A']);
  });

  it('throws when no eligible players exist', () => {
    const playerA = makePlayer('A', [card('A', 'hearts'), card('A', 'diamonds')], true);
    const playerB = makePlayer('B', [card('4', 'clubs'), card('5', 'spades')], true);
    expect(() => determineWinner([playerA, playerB], community)).toThrow();
  });

  it('correctly ranks hands — flush beats straight', () => {
    const localCommunity: Card[] = [
      card('2', 'hearts'),
      card('5', 'hearts'),
      card('9', 'hearts'),
      card('K', 'spades'),
      card('3', 'clubs'),
    ];
    // A has a flush (5 hearts)
    const playerA = makePlayer('A', [card('A', 'hearts'), card('J', 'hearts')]);
    // B has a straight (A-2-3-4-5 using 2/5 on board)
    const playerB = makePlayer('B', [card('A', 'clubs'), card('4', 'diamonds')]);
    const result = determineWinner([playerA, playerB], localCommunity);
    expect(result.winnerIds).toEqual(['A']);
  });

  it('handles 3-way tie correctly', () => {
    // All three players play the board (royal flush on board)
    const royalBoard: Card[] = [
      card('A', 'spades'),
      card('K', 'spades'),
      card('Q', 'spades'),
      card('J', 'spades'),
      card('10', 'spades'),
    ];
    const p1 = makePlayer('p1', [card('2', 'clubs'), card('3', 'hearts')]);
    const p2 = makePlayer('p2', [card('4', 'clubs'), card('5', 'hearts')]);
    const p3 = makePlayer('p3', [card('6', 'clubs'), card('7', 'hearts')]);
    const result = determineWinner([p1, p2, p3], royalBoard);
    expect(result.winnerIds).toHaveLength(3);
  });
});
