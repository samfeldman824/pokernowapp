import { validateAction } from '../validation';
import { GameState, GamePhase, PlayerAction, Player } from '@poker/types';

// ─── helpers ─────────────────────────────────────────────────────────────────

function makePlayer(
  id: string,
  overrides: Partial<Player> = {}
): Player {
  return {
    id,
    displayName: id,
    seatNumber: 1,
    chipStack: 1000,
    isActive: true,
    isFolded: false,
    isAllIn: false,
    currentBet: 0,
    totalContribution: 0,
    ...overrides,
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  const players: Player[] = [
    makePlayer('alice', { seatNumber: 1 }),
    makePlayer('bob', { seatNumber: 2 }),
  ];
  return {
    tableId: 'table-1',
    phase: GamePhase.PREFLOP,
    players,
    pot: 30,
    sidePots: [],
    communityCards: [],
    currentTurn: 'alice',
    dealerSeat: 1,
    smallBlindSeat: 1,
    bigBlindSeat: 2,
    lastAction: undefined,
    minBet: 10,
    currentBet: 20,
    handNumber: 1,
    bigBlind: 20,
    playersToAct: ['alice'],
    ...overrides,
  };
}

// ─── phase guard ─────────────────────────────────────────────────────────────

describe('phase guard', () => {
  it('rejects actions during WAITING', () => {
    const state = makeState({ phase: GamePhase.WAITING });
    expect(validateAction(state, 'alice', PlayerAction.FOLD)).toMatchObject({ valid: false });
  });

  it('rejects actions during SHOWDOWN', () => {
    const state = makeState({ phase: GamePhase.SHOWDOWN });
    expect(validateAction(state, 'alice', PlayerAction.FOLD)).toMatchObject({ valid: false });
  });
});

// ─── turn guard ──────────────────────────────────────────────────────────────

describe('turn guard', () => {
  it('rejects when it is not the player\'s turn', () => {
    const state = makeState({ currentTurn: 'alice' });
    const result = validateAction(state, 'bob', PlayerAction.CHECK);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/not your turn/i);
  });

  it('accepts when it is the player\'s turn', () => {
    const state = makeState({ currentTurn: 'alice', currentBet: 0 });
    const alice = state.players.find((p) => p.id === 'alice')!;
    // Reset so alice owes nothing → CHECK is valid
    alice.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.CHECK).valid).toBe(true);
  });
});

// ─── player state guards ─────────────────────────────────────────────────────

describe('player state guards', () => {
  it('rejects action from a folded player', () => {
    const state = makeState({
      players: [makePlayer('alice', { seatNumber: 1, isFolded: true }), makePlayer('bob', { seatNumber: 2 })],
    });
    expect(validateAction(state, 'alice', PlayerAction.FOLD)).toMatchObject({ valid: false });
  });

  it('rejects action from an all-in player', () => {
    const state = makeState({
      players: [makePlayer('alice', { seatNumber: 1, isAllIn: true }), makePlayer('bob', { seatNumber: 2 })],
    });
    expect(validateAction(state, 'alice', PlayerAction.CALL)).toMatchObject({ valid: false });
  });

  it('rejects action from an unknown player id', () => {
    const state = makeState();
    expect(validateAction(state, 'ghost', PlayerAction.FOLD)).toMatchObject({ valid: false });
  });
});

// ─── FOLD ────────────────────────────────────────────────────────────────────

describe('FOLD', () => {
  it('is always valid when it is the player\'s turn', () => {
    const state = makeState({ currentBet: 100, currentTurn: 'alice' });
    expect(validateAction(state, 'alice', PlayerAction.FOLD).valid).toBe(true);
  });
});

// ─── CHECK ───────────────────────────────────────────────────────────────────

describe('CHECK', () => {
  it('is valid when there is nothing to call', () => {
    const state = makeState({ currentBet: 0, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.CHECK).valid).toBe(true);
  });

  it('is valid when the player has already matched the current bet', () => {
    const state = makeState({ currentBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 20;
    expect(validateAction(state, 'alice', PlayerAction.CHECK).valid).toBe(true);
  });

  it('is invalid when there is a bet to call', () => {
    const state = makeState({ currentBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    const result = validateAction(state, 'alice', PlayerAction.CHECK);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/call/i);
  });
});

// ─── CALL ────────────────────────────────────────────────────────────────────

describe('CALL', () => {
  it('is valid when there is something to call', () => {
    const state = makeState({ currentBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.CALL).valid).toBe(true);
  });

  it('is invalid when there is nothing to call', () => {
    const state = makeState({ currentBet: 0, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    const result = validateAction(state, 'alice', PlayerAction.CALL);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/check instead/i);
  });

  it('is valid even when player stack is smaller than call amount (partial call = all-in)', () => {
    const state = makeState({ currentBet: 500, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.chipStack = 200;
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.CALL).valid).toBe(true);
  });

  it('is invalid when the player has no chips', () => {
    const state = makeState({ currentBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.chipStack = 0;
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.CALL).valid).toBe(false);
  });
});

// ─── RAISE ───────────────────────────────────────────────────────────────────

describe('RAISE', () => {
  it('is valid with a legal raise amount', () => {
    // currentBet=20 (alice owes 20 to call), minBet=20. Raise to 60: amount=60, increment=40 >= 20
    const state = makeState({ currentBet: 20, minBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.RAISE, 60).valid).toBe(true);
  });

  it('is invalid when raise increment is below minimum', () => {
    // callAmount=20, minBet=20. Raise increment must be >= 20. amount=30 → increment=10
    const state = makeState({ currentBet: 20, minBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    const result = validateAction(state, 'alice', PlayerAction.RAISE, 30);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/at least/i);
  });

  it('is invalid when amount is undefined', () => {
    const state = makeState({ currentTurn: 'alice' });
    expect(validateAction(state, 'alice', PlayerAction.RAISE, undefined).valid).toBe(false);
  });

  it('is invalid when amount exceeds player chip stack', () => {
    const state = makeState({ currentBet: 0, minBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.chipStack = 100;
    const result = validateAction(state, 'alice', PlayerAction.RAISE, 200);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/insufficient/i);
  });

  it('is valid when raise equals exactly the minimum', () => {
    // No bet yet (currentBet=0, player.currentBet=0). callAmount=0. amount=minBet=20.
    const state = makeState({ currentBet: 0, minBet: 20, currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.currentBet = 0;
    expect(validateAction(state, 'alice', PlayerAction.RAISE, 20).valid).toBe(true);
  });
});

// ─── ALL_IN ───────────────────────────────────────────────────────────────────

describe('ALL_IN', () => {
  it('is valid when the player has chips', () => {
    const state = makeState({ currentTurn: 'alice' });
    expect(validateAction(state, 'alice', PlayerAction.ALL_IN).valid).toBe(true);
  });

  it('is invalid when the player has no chips', () => {
    const state = makeState({ currentTurn: 'alice' });
    state.players.find((p) => p.id === 'alice')!.chipStack = 0;
    expect(validateAction(state, 'alice', PlayerAction.ALL_IN).valid).toBe(false);
  });
});
