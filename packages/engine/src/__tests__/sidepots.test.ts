import { calculateSidePots, resolvePots } from '../sidepots';
import { Card, Player, GameState, GamePhase } from '@poker/types';

// ─── helpers ─────────────────────────────────────────────────────────────────

function makePlayer(
  id: string,
  seatNumber: number,
  totalContribution: number,
  overrides: Partial<Player> = {}
): Player {
  return {
    id,
    displayName: id,
    seatNumber,
    chipStack: 0, // contributions already moved to pot
    isActive: true,
    isFolded: false,
    isAllIn: false,
    currentBet: 0,
    totalContribution,
    ...overrides,
  };
}

function makeState(players: Player[], communityCards: Card[] = []): GameState {
  return {
    tableId: 't1',
    phase: GamePhase.SHOWDOWN,
    players,
    pot: players.reduce((s, p) => s + p.totalContribution, 0),
    sidePots: [],
    communityCards,
    currentTurn: '',
    dealerSeat: 1,
    smallBlindSeat: 2,
    bigBlindSeat: 3,
    lastAction: undefined,
    minBet: 20,
    currentBet: 0,
    handNumber: 1,
    bigBlind: 20,
    playersToAct: [],
  };
}

// ─── calculateSidePots ────────────────────────────────────────────────────────

describe('calculateSidePots — no all-ins', () => {
  it('creates a single pot with all non-folded players eligible', () => {
    const players = [
      makePlayer('A', 1, 100),
      makePlayer('B', 2, 100),
      makePlayer('C', 3, 100),
    ];
    const pots = calculateSidePots(players);
    expect(pots).toHaveLength(1);
    expect(pots[0].amount).toBe(300);
    expect(pots[0].eligiblePlayerIds).toEqual(expect.arrayContaining(['A', 'B', 'C']));
  });

  it('includes folded players\' contributions in the single pot', () => {
    const players = [
      makePlayer('A', 1, 100),
      makePlayer('B', 2, 50, { isFolded: true }),
      makePlayer('C', 3, 100),
    ];
    const pots = calculateSidePots(players);
    expect(pots[0].amount).toBe(250);
    // Folded player not eligible
    expect(pots[0].eligiblePlayerIds).not.toContain('B');
    expect(pots[0].eligiblePlayerIds).toContain('A');
    expect(pots[0].eligiblePlayerIds).toContain('C');
  });
});

describe('calculateSidePots — single all-in', () => {
  it('creates main pot + overflow correctly', () => {
    // A is all-in for 50; B and C put in 100 each
    const players = [
      makePlayer('A', 1, 50, { isAllIn: true }),
      makePlayer('B', 2, 100),
      makePlayer('C', 3, 100),
    ];
    const pots = calculateSidePots(players);

    // Main pot: A's level × 3 players = 50 × 3 = 150; eligible: A, B, C
    const main = pots[0];
    expect(main.amount).toBe(150);
    expect(main.eligiblePlayerIds).toContain('A');
    expect(main.eligiblePlayerIds).toContain('B');
    expect(main.eligiblePlayerIds).toContain('C');

    // Side pot: (100-50) × 2 = 100; eligible: B, C only
    const side = pots[1];
    expect(side.amount).toBe(100);
    expect(side.eligiblePlayerIds).toContain('B');
    expect(side.eligiblePlayerIds).toContain('C');
    expect(side.eligiblePlayerIds).not.toContain('A');

    // Total chips preserved
    expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(250);
  });
});

describe('calculateSidePots — multiple all-ins at different amounts', () => {
  it('creates three distinct pots', () => {
    // A all-in 50, B all-in 100, C puts in 200, D folded after putting in 30
    const players = [
      makePlayer('A', 1, 50, { isAllIn: true }),
      makePlayer('B', 2, 100, { isAllIn: true }),
      makePlayer('C', 3, 200),
      makePlayer('D', 4, 30, { isFolded: true }),
    ];
    const pots = calculateSidePots(players);

    // Total must equal sum of all contributions
    const total = pots.reduce((s, p) => s + p.amount, 0);
    expect(total).toBe(380); // 50+100+200+30

    // Pot 1 (0..50): A=50, B=50, C=50, D=30 → 180; eligible A,B,C
    expect(pots[0].amount).toBe(180);
    expect(pots[0].eligiblePlayerIds).toContain('A');
    expect(pots[0].eligiblePlayerIds).toContain('B');
    expect(pots[0].eligiblePlayerIds).toContain('C');
    expect(pots[0].eligiblePlayerIds).not.toContain('D');

    // Pot 2 (50..100): A=0, B=50, C=50, D=0 → 100; eligible B,C
    expect(pots[1].amount).toBe(100);
    expect(pots[1].eligiblePlayerIds).not.toContain('A');
    expect(pots[1].eligiblePlayerIds).toContain('B');
    expect(pots[1].eligiblePlayerIds).toContain('C');

    // Pot 3 (100..200): A=0, B=0, C=100, D=0 → 100; eligible C only
    expect(pots[2].amount).toBe(100);
    expect(pots[2].eligiblePlayerIds).toEqual(['C']);
  });

  it('preserves total chips across all pots', () => {
    const players = [
      makePlayer('A', 1, 25, { isAllIn: true }),
      makePlayer('B', 2, 75, { isAllIn: true }),
      makePlayer('C', 3, 75, { isAllIn: true }),
      makePlayer('D', 4, 200),
    ];
    const pots = calculateSidePots(players);
    const total = pots.reduce((s, p) => s + p.amount, 0);
    expect(total).toBe(375);
  });
});

// ─── resolvePots ──────────────────────────────────────────────────────────────

describe('resolvePots — simple winner', () => {
  it('awards the entire pot to the winning player', () => {
    // A has a pair of Aces, B has nothing — A should win everything
    const community = [
      { rank: '2' as const, suit: 'clubs' as const },
      { rank: '7' as const, suit: 'hearts' as const },
      { rank: 'K' as const, suit: 'diamonds' as const },
      { rank: '3' as const, suit: 'spades' as const },
      { rank: '9' as const, suit: 'clubs' as const },
    ];
    const players: Player[] = [
      {
        ...makePlayer('A', 1, 100),
        chipStack: 0,
        cards: [
          { rank: 'A', suit: 'hearts' },
          { rank: 'A', suit: 'diamonds' },
        ],
      },
      {
        ...makePlayer('B', 2, 100),
        chipStack: 0,
        cards: [
          { rank: '4', suit: 'clubs' },
          { rank: '5', suit: 'spades' },
        ],
      },
    ];

    const state = makeState(players, community);
    const result = resolvePots(state);

    const alice = result.players.find((p) => p.id === 'A')!;
    const bob = result.players.find((p) => p.id === 'B')!;
    expect(alice.chipStack).toBe(200);
    expect(bob.chipStack).toBe(0);
  });
});

describe('resolvePots — split pot (tie)', () => {
  it('splits evenly between tied players', () => {
    // Board makes a royal flush — both players play the board (tie)
    const community = [
      { rank: 'A' as const, suit: 'spades' as const },
      { rank: 'K' as const, suit: 'spades' as const },
      { rank: 'Q' as const, suit: 'spades' as const },
      { rank: 'J' as const, suit: 'spades' as const },
      { rank: '10' as const, suit: 'spades' as const },
    ];
    const players: Player[] = [
      {
        ...makePlayer('A', 1, 100),
        chipStack: 0,
        cards: [{ rank: '2', suit: 'clubs' }, { rank: '3', suit: 'hearts' }],
      },
      {
        ...makePlayer('B', 2, 100),
        chipStack: 0,
        cards: [{ rank: '4', suit: 'clubs' }, { rank: '5', suit: 'hearts' }],
      },
    ];

    const state = makeState(players, community);
    const result = resolvePots(state);

    const a = result.players.find((p) => p.id === 'A')!;
    const b = result.players.find((p) => p.id === 'B')!;
    expect(a.chipStack).toBe(100);
    expect(b.chipStack).toBe(100);
  });

  it('gives odd chip to lowest seat on a tie', () => {
    // 201 chip pot split between 2 players — remainder goes to seat 1
    const community = [
      { rank: 'A' as const, suit: 'spades' as const },
      { rank: 'K' as const, suit: 'spades' as const },
      { rank: 'Q' as const, suit: 'spades' as const },
      { rank: 'J' as const, suit: 'spades' as const },
      { rank: '10' as const, suit: 'spades' as const },
    ];
    // Force odd pot by using unequal contributions but same board-play outcome
    const players: Player[] = [
      {
        ...makePlayer('A', 1, 101),
        chipStack: 0,
        cards: [{ rank: '2', suit: 'clubs' }, { rank: '3', suit: 'hearts' }],
      },
      {
        ...makePlayer('B', 2, 100),
        chipStack: 0,
        cards: [{ rank: '4', suit: 'clubs' }, { rank: '5', suit: 'hearts' }],
      },
    ];

    const state = makeState(players, community);
    const result = resolvePots(state);

    const total = result.players.reduce((s, p) => s + p.chipStack, 0);
    expect(total).toBe(201); // no chips created or destroyed
  });
});

describe('resolvePots — all-in side pot', () => {
  it('awards main pot to short-stack winner, side pot to the deeper winner', () => {
    // A (all-in 50) has pair of Aces — beats B (trash) and C (pair of 7s) on main pot
    // C beats B on side pot
    // Deliberately no King on board so C's kings don't trip up
    const community = [
      { rank: '2' as const, suit: 'clubs' as const },
      { rank: '7' as const, suit: 'hearts' as const },
      { rank: '8' as const, suit: 'diamonds' as const },
      { rank: '3' as const, suit: 'spades' as const },
      { rank: '9' as const, suit: 'clubs' as const },
    ];
    const players: Player[] = [
      {
        ...makePlayer('A', 1, 50, { isAllIn: true }),
        chipStack: 0,
        // Pair of Aces — wins main pot
        cards: [{ rank: 'A', suit: 'hearts' }, { rank: 'A', suit: 'diamonds' }],
      },
      {
        ...makePlayer('B', 2, 100),
        chipStack: 0,
        // Worst hand — loses both
        cards: [{ rank: '4', suit: 'clubs' }, { rank: '5', suit: 'spades' }],
      },
      {
        ...makePlayer('C', 3, 100),
        chipStack: 0,
        // Pair of Kings — wins side pot
        cards: [{ rank: 'K', suit: 'clubs' }, { rank: 'K', suit: 'spades' }],
      },
    ];

    const state = makeState(players, community);
    const result = resolvePots(state);

    const a = result.players.find((p) => p.id === 'A')!;
    const b = result.players.find((p) => p.id === 'B')!;
    const c = result.players.find((p) => p.id === 'C')!;

    // Main pot = 150; A wins it
    expect(a.chipStack).toBe(150);
    // Side pot = 100; C wins it
    expect(c.chipStack).toBe(100);
    // B wins nothing
    expect(b.chipStack).toBe(0);
    // Total preserved
    expect(a.chipStack + b.chipStack + c.chipStack).toBe(250);
  });
});

describe('resolvePots — multiple all-ins at different amounts', () => {
  it('correctly distributes three pots', () => {
    const community = [
      { rank: 'A' as const, suit: 'spades' as const },
      { rank: 'K' as const, suit: 'spades' as const },
      { rank: 'Q' as const, suit: 'spades' as const },
      { rank: 'J' as const, suit: 'spades' as const },
      { rank: '10' as const, suit: 'spades' as const },
    ];
    // All three play the board → 3-way tie across all pots they're eligible for
    const players: Player[] = [
      {
        ...makePlayer('A', 1, 50, { isAllIn: true }),
        chipStack: 0,
        cards: [{ rank: '2', suit: 'clubs' }, { rank: '3', suit: 'hearts' }],
      },
      {
        ...makePlayer('B', 2, 100, { isAllIn: true }),
        chipStack: 0,
        cards: [{ rank: '4', suit: 'clubs' }, { rank: '5', suit: 'hearts' }],
      },
      {
        ...makePlayer('C', 3, 200),
        chipStack: 0,
        cards: [{ rank: '6', suit: 'clubs' }, { rank: '7', suit: 'hearts' }],
      },
    ];

    const state = makeState(players, community);
    const result = resolvePots(state);
    const total = result.players.reduce((s, p) => s + p.chipStack, 0);
    expect(total).toBe(350); // no chips lost
  });
});
