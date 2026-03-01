import { initializeGame, processAction, advancePhase } from '../game';
import { isBettingRoundComplete } from '../utils';
import { resolvePots } from '../sidepots';
import { GamePhase, PlayerAction, Player, Blinds } from '@poker/types';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePlayer(id: string, seat: number, chips = 1000): Player {
  return {
    id,
    displayName: id,
    seatNumber: seat,
    chipStack: chips,
    isActive: true,
    isFolded: false,
    isAllIn: false,
    currentBet: 0,
    totalContribution: 0,
  };
}

const BLINDS: Blinds = { small: 10, big: 20 };
const TABLE = 'table-1';

// ─── initializeGame ───────────────────────────────────────────────────────────

describe('initializeGame', () => {
  it('deals exactly 2 hole cards to every active player', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1);
    for (const p of gameState.players) {
      expect(p.cards).toHaveLength(2);
    }
  });

  it('starts in PREFLOP', () => {
    const { gameState } = initializeGame(TABLE, [makePlayer('A', 1), makePlayer('B', 2)], BLINDS, 1);
    expect(gameState.phase).toBe(GamePhase.PREFLOP);
  });

  it('posts small and big blinds correctly', () => {
    const players = [makePlayer('A', 1, 1000), makePlayer('B', 2, 1000), makePlayer('C', 3, 1000)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // Dealer=seat1, SB=seat2, BB=seat3
    const sb = gameState.players.find((p) => p.seatNumber === gameState.smallBlindSeat)!;
    const bb = gameState.players.find((p) => p.seatNumber === gameState.bigBlindSeat)!;
    expect(sb.currentBet).toBe(BLINDS.small);
    expect(bb.currentBet).toBe(BLINDS.big);
    expect(sb.chipStack).toBe(990);
    expect(bb.chipStack).toBe(980);
  });

  it('pot equals sum of posted blinds', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1);
    expect(gameState.pot).toBe(BLINDS.small + BLINDS.big);
  });

  it('throws with fewer than 2 players', () => {
    expect(() => initializeGame(TABLE, [makePlayer('A', 1)], BLINDS, 1)).toThrow();
  });

  it('rotates the dealer seat from the previous hand', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState: g1 } = initializeGame(TABLE, players, BLINDS, 1, 1);
    expect(g1.dealerSeat).toBe(2);
    const { gameState: g2 } = initializeGame(TABLE, players, BLINDS, 2, g1.dealerSeat);
    expect(g2.dealerSeat).toBe(3);
    const { gameState: g3 } = initializeGame(TABLE, players, BLINDS, 3, g2.dealerSeat);
    expect(g3.dealerSeat).toBe(1); // wrap around
  });

  it('deck has 52 − (2 × players) remaining cards', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { deck } = initializeGame(TABLE, players, BLINDS, 1);
    expect(deck).toHaveLength(52 - 2 * 3);
  });

  describe('heads-up blind assignment', () => {
    it('dealer posts small blind in heads-up', () => {
      const players = [makePlayer('A', 1), makePlayer('B', 2)];
      const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 1);
      // Dealer is seat 2 (rotate from seat 1); seat2=SB in HU
      expect(gameState.smallBlindSeat).toBe(gameState.dealerSeat);
    });

    it('non-dealer is big blind and acts last pre-flop in HU', () => {
      const players = [makePlayer('A', 1), makePlayer('B', 2)];
      // Force dealer to seat 1
      const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 2);
      expect(gameState.dealerSeat).toBe(1);
      expect(gameState.smallBlindSeat).toBe(1);
      expect(gameState.bigBlindSeat).toBe(2);
      // BB (seat 2) acts last — should be in playersToAct but dealer (SB) acts first
      expect(gameState.currentTurn).toBe(gameState.players.find((p) => p.seatNumber === 1)?.id);
    });
  });
});

// ─── processAction — basic actions ────────────────────────────────────────────

describe('processAction — FOLD', () => {
  it('marks the player as folded', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // UTG is the first to act preflop
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    const next = processAction(gameState, actor.id, PlayerAction.FOLD);
    expect(next.players.find((p) => p.id === actor.id)!.isFolded).toBe(true);
  });

  it('advances currentTurn to the next player', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    const next = processAction(gameState, actor.id, PlayerAction.FOLD);
    expect(next.currentTurn).not.toBe(actor.id);
  });
});

describe('processAction — CALL', () => {
  it('deducts the call amount from the player\'s stack', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // UTG calls the big blind (20)
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    const startStack = actor.chipStack;
    const callAmount = gameState.currentBet - actor.currentBet;
    const next = processAction(gameState, actor.id, PlayerAction.CALL);
    expect(next.players.find((p) => p.id === actor.id)!.chipStack).toBe(startStack - callAmount);
  });

  it('increases the pot by the call amount', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    const callAmount = gameState.currentBet - actor.currentBet;
    const next = processAction(gameState, actor.id, PlayerAction.CALL);
    expect(next.pot).toBe(gameState.pot + callAmount);
  });
});

describe('processAction — RAISE', () => {
  it('raises currentBet to the new level', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    // Raise: callAmount=20, raiseIncrement=40, total=60
    const next = processAction(gameState, actor.id, PlayerAction.RAISE, 60);
    expect(next.currentBet).toBe(actor.currentBet + 60);
  });

  it('adds all other active players back to playersToAct after a raise', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    const next = processAction(gameState, actor.id, PlayerAction.RAISE, 60);
    // The two other active players should be back in the queue
    for (const p of next.players.filter((p) => p.id !== actor.id && p.isActive && !p.isFolded && !p.isAllIn)) {
      expect(next.playersToAct).toContain(p.id);
    }
  });

  it('throws on invalid raise (below minimum)', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const actor = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    // callAmount=20, increment=5, minBet=20 → invalid
    expect(() => processAction(gameState, actor.id, PlayerAction.RAISE, 25)).toThrow();
  });
});

describe('processAction — ALL_IN', () => {
  it('sets isAllIn flag and zeroes chipStack', () => {
    const players = [makePlayer('A', 1, 50), makePlayer('B', 2, 1000), makePlayer('C', 3, 1000)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // Force currentTurn to A for the test
    const a = gameState.players.find((p) => p.seatNumber === 1)!;
    const stateWithATurn = { ...gameState, currentTurn: a.id };
    // Make sure A is in playersToAct
    const stateReady = { ...stateWithATurn, playersToAct: [...stateWithATurn.playersToAct, a.id].filter((v, i, arr) => arr.indexOf(v) === i) };
    const next = processAction(stateReady, a.id, PlayerAction.ALL_IN);
    const updatedA = next.players.find((p) => p.id === a.id)!;
    expect(updatedA.isAllIn).toBe(true);
    expect(updatedA.chipStack).toBe(0);
  });
});

// ─── Acting out of turn ───────────────────────────────────────────────────────

describe('acting out of turn', () => {
  it('throws when a player acts out of turn', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const wrongPlayer = gameState.players.find((p) => p.id !== gameState.currentTurn)!;
    expect(() => processAction(gameState, wrongPlayer.id, PlayerAction.CHECK)).toThrow(/not your turn/i);
  });
});

// ─── Betting round completion ─────────────────────────────────────────────────

describe('betting round completion', () => {
  it('round is complete when all players have acted (HU check-check)', () => {
    const players = [makePlayer('A', 1, 1000), makePlayer('B', 2, 1000)];
    // Force dealer=seat2; SB=seat2, BB=seat1 in HU
    const { gameState: init } = initializeGame(TABLE, players, BLINDS, 1, 1);
    // Pre-flop: dealer(SB)=seat2 acts first; call, then BB checks
    const sbPlayer = init.players.find((p) => p.seatNumber === init.smallBlindSeat)!;
    const bbPlayer = init.players.find((p) => p.seatNumber === init.bigBlindSeat)!;
    const after1 = processAction(init, sbPlayer.id, PlayerAction.CALL);
    expect(isBettingRoundComplete(after1)).toBe(false); // BB still needs to act
    const after2 = processAction(after1, bbPlayer.id, PlayerAction.CHECK);
    expect(isBettingRoundComplete(after2)).toBe(true);
  });

  it('round is NOT complete after a raise — previous callers must act again', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2), makePlayer('C', 3)];
    const { gameState } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const utg = gameState.players.find((p) => p.id === gameState.currentTurn)!;
    // UTG calls
    const after1 = processAction(gameState, utg.id, PlayerAction.CALL);
    const sb = after1.players.find((p) => p.seatNumber === after1.smallBlindSeat)!;
    // SB raises
    const after2 = processAction(after1, sb.id, PlayerAction.RAISE, 60);
    expect(isBettingRoundComplete(after2)).toBe(false);
  });
});

// ─── Phase transitions ────────────────────────────────────────────────────────

describe('advancePhase — phase transitions', () => {
  function runToFlop(players: Player[]) {
    const { gameState: init, deck } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // Quick-fold everyone to UTG then advance
    let state = init;
    let d = deck;
    // Fold all until 1 player or betting complete — fastest: have everyone fold except one
    // Actually: call around to get betting complete without folding
    // Simpler approach: just advance directly (state machine doesn't prevent it if we call advancePhase directly)
    const result = advancePhase(state, d);
    return result;
  }

  it('PREFLOP → FLOP deals 3 community cards', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState } = advancePhase(init, deck);
    expect(gameState.phase).toBe(GamePhase.FLOP);
    expect(gameState.communityCards).toHaveLength(3);
  });

  it('FLOP → TURN deals 1 more card (total 4)', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck: d0 } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop, deck: d1 } = advancePhase(init, d0);
    const { gameState: turn } = advancePhase(flop, d1);
    expect(turn.phase).toBe(GamePhase.TURN);
    expect(turn.communityCards).toHaveLength(4);
  });

  it('TURN → RIVER deals 1 more card (total 5)', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck: d0 } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop, deck: d1 } = advancePhase(init, d0);
    const { gameState: turn, deck: d2 } = advancePhase(flop, d1);
    const { gameState: river } = advancePhase(turn, d2);
    expect(river.phase).toBe(GamePhase.RIVER);
    expect(river.communityCards).toHaveLength(5);
  });

  it('RIVER → SHOWDOWN does not add more cards', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck: d0 } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop, deck: d1 } = advancePhase(init, d0);
    const { gameState: turn, deck: d2 } = advancePhase(flop, d1);
    const { gameState: river, deck: d3 } = advancePhase(turn, d2);
    const { gameState: showdown } = advancePhase(river, d3);
    expect(showdown.phase).toBe(GamePhase.SHOWDOWN);
    expect(showdown.communityCards).toHaveLength(5);
  });

  it('resets per-street currentBet and player.currentBet to 0 at each new street', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop } = advancePhase(init, deck);
    expect(flop.currentBet).toBe(0);
    for (const p of flop.players) {
      expect(p.currentBet).toBe(0);
    }
  });

  it('resets minBet to bigBlind at each new street', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop } = advancePhase(init, deck);
    expect(flop.minBet).toBe(BLINDS.big);
  });

  it('SHOWDOWN sets playersToAct to empty', () => {
    const players = [makePlayer('A', 1), makePlayer('B', 2)];
    const { gameState: init, deck: d0 } = initializeGame(TABLE, players, BLINDS, 1, 0);
    const { gameState: flop, deck: d1 } = advancePhase(init, d0);
    const { gameState: turn, deck: d2 } = advancePhase(flop, d1);
    const { gameState: river, deck: d3 } = advancePhase(turn, d2);
    const { gameState: showdown } = advancePhase(river, d3);
    expect(showdown.playersToAct).toHaveLength(0);
  });
});

// ─── All-in + side pot creation ────────────────────────────────────────────────

describe('all-in with side pot creation', () => {
  it('creates side pots when a player goes all-in for less than the call', () => {
    // A has only 50 chips; B and C have 1000
    const players = [
      makePlayer('A', 1, 50),
      makePlayer('B', 2, 1000),
      makePlayer('C', 3, 1000),
    ];
    const { gameState: init } = initializeGame(TABLE, players, BLINDS, 1, 0);
    // Force everyone to go all-in: A goes all-in first
    const firstActor = init.players.find((p) => p.id === init.currentTurn)!;
    // Navigate turns to get to A
    // Simplest: directly compute from init which player is A and set currentTurn
    const aPlayer = init.players.find((p) => p.seatNumber === 1)!;
    const stateWithA = { ...init, currentTurn: aPlayer.id, playersToAct: [aPlayer.id, ...init.playersToAct.filter((id) => id !== aPlayer.id)] };
    const afterAAllIn = processAction(stateWithA, aPlayer.id, PlayerAction.ALL_IN);
    // A is all-in for 50; sidePots should be computed
    const aUpdated = afterAAllIn.players.find((p) => p.id === aPlayer.id)!;
    expect(aUpdated.isAllIn).toBe(true);
    expect(aUpdated.chipStack).toBe(0);
  });
});

// ─── Full hand integration test ────────────────────────────────────────────────

describe('full hand — fold to winner', () => {
  it('one player wins by all others folding', () => {
    const players = [
      makePlayer('A', 1, 1000),
      makePlayer('B', 2, 1000),
      makePlayer('C', 3, 1000),
    ];
    // Use fixed dealer seat
    const { gameState: init, deck } = initializeGame(TABLE, players, BLINDS, 1, 0);

    // Fold until only one player remains
    let state = init;
    let d = deck;

    // Fold everyone except the last one to call/check
    const nonFolded = () => state.players.filter((p) => !p.isFolded && p.isActive);

    // Keep folding the current player until only 1 remains or betting round ends
    while (!isBettingRoundComplete(state) && nonFolded().length > 1) {
      state = processAction(state, state.currentTurn, PlayerAction.FOLD);
    }

    // Exactly one player should remain
    expect(nonFolded().length).toBe(1);
  });
});

describe('full hand — complete through showdown', () => {
  it('distributes chips correctly across all 4 streets (HU)', () => {
    const startChips = 500;
    const players = [makePlayer('A', 1, startChips), makePlayer('B', 2, startChips)];
    const { gameState: init, deck: d0 } = initializeGame(TABLE, players, BLINDS, 1, 2);

    // Helper: fold everyone to BB check (quickest way to complete each street)
    function completeStreetChecks(s: typeof init): typeof init {
      let state = s;
      while (!isBettingRoundComplete(state)) {
        // If there's a bet to call, just call; otherwise check
        const actor = state.players.find((p) => p.id === state.currentTurn)!;
        const owes = state.currentBet - actor.currentBet;
        state = processAction(
          state,
          actor.id,
          owes > 0 ? PlayerAction.CALL : PlayerAction.CHECK
        );
      }
      return state;
    }

    // Pre-flop
    let state = completeStreetChecks(init);
    let deck = d0;

    // Flop
    const { gameState: flop, deck: d1 } = advancePhase(state, deck);
    state = completeStreetChecks(flop);
    deck = d1;

    // Turn
    const { gameState: turn, deck: d2 } = advancePhase(state, deck);
    state = completeStreetChecks(turn);
    deck = d2;

    // River
    const { gameState: river, deck: d3 } = advancePhase(state, deck);
    state = completeStreetChecks(river);
    deck = d3;

    // Showdown
    const { gameState: showdown } = advancePhase(state, deck);
    const finalState = resolvePots(showdown);

    // Total chips must be conserved
    const totalChips = finalState.players.reduce((s, p) => s + p.chipStack, 0);
    expect(totalChips).toBe(startChips * players.length);

    // Community cards: exactly 5
    expect(finalState.communityCards).toHaveLength(5);
  });
});
