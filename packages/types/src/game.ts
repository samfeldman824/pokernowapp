// ─── Primitives ──────────────────────────────────────────────────────────────

export type Suit = 'hearts' | 'diamonds' | 'clubs' | 'spades';

export type Rank =
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'
  | 'A';

// ─── Card ────────────────────────────────────────────────────────────────────

export interface Card {
  suit: Suit;
  rank: Rank;
}

// ─── Enums ───────────────────────────────────────────────────────────────────

export enum GamePhase {
  WAITING = 'WAITING',
  PREFLOP = 'PREFLOP',
  FLOP = 'FLOP',
  TURN = 'TURN',
  RIVER = 'RIVER',
  SHOWDOWN = 'SHOWDOWN',
}

export enum PlayerAction {
  FOLD = 'FOLD',
  CHECK = 'CHECK',
  CALL = 'CALL',
  RAISE = 'RAISE',
  ALL_IN = 'ALL_IN',
}

// ─── Player ──────────────────────────────────────────────────────────────────

export interface Player {
  id: string;
  displayName: string;
  seatNumber: number;
  chipStack: number;
  isActive: boolean;
  isFolded: boolean;
  isAllIn: boolean;
  /** Hole cards — omitted for opponents, present for the receiving player */
  cards?: Card[];
  /** Amount bet in the current street (reset each phase) */
  currentBet: number;
  /** Total chips contributed to the pot this hand (all streets combined) */
  totalContribution: number;
}

// ─── Side Pot ────────────────────────────────────────────────────────────────

/** A separate pot created when one or more players are all-in */
export interface SidePot {
  amount: number;
  /** IDs of players eligible to win this pot */
  eligiblePlayerIds: string[];
}

// ─── Game State ──────────────────────────────────────────────────────────────

export interface GameState {
  tableId: string;
  phase: GamePhase;
  players: Player[];
  pot: number;
  sidePots: SidePot[];
  communityCards: Card[];
  /** ID of the player whose turn it is; empty string when not in an active hand */
  currentTurn: string;
  dealerSeat: number;
  smallBlindSeat: number;
  bigBlindSeat: number;
  lastAction?: PlayerAction;
  /** Minimum legal bet/raise amount (the minimum raise increment) */
  minBet: number;
  /** The highest bet placed this street that others must match */
  currentBet: number;
  /** Monotonically increasing hand counter for this table */
  handNumber: number;
  /** Table's big blind value — used to reset minBet at each new street */
  bigBlind: number;
  /**
   * Player IDs who still need to act this street.
   * Initialized at the start of each street; a raise re-populates it with all
   * other active players so they get another chance to act.
   */
  playersToAct: string[];
}

// ─── Engine helpers ──────────────────────────────────────────────────────────

export interface Blinds {
  small: number;
  big: number;
}

export interface ValidationResult {
  valid: boolean;
  reason?: string;
}

export interface HandEvaluation {
  /** Numeric rank: higher = better hand (1–9 scale used by pokersolver) */
  rank: number;
  /** Human-readable description, e.g. "Flush, Ace High" */
  description: string;
}

export interface WinnerResult {
  /** One or more winning player IDs (multiple on a tie) */
  winnerIds: string[];
  /** Map of playerId → hand description */
  handDescriptions: Record<string, string>;
}
