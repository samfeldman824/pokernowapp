import { GamePhase, GameState, Player, PlayerAction } from './game';

// ─── Event name constants ────────────────────────────────────────────────────

export enum SocketEvents {
  // Client → Server
  JOIN_TABLE = 'join-table',
  SIT_DOWN = 'sit-down',
  STAND_UP = 'stand-up',
  LEAVE_TABLE = 'leave-table',
  PLAYER_ACTION = 'player-action',
  START_GAME = 'start-game',
  CHAT_MESSAGE = 'chat-message',

  // Server → Client
  TABLE_STATE = 'table-state',
  GAME_STATE_UPDATE = 'game-state-update',
  ACTION_REQUIRED = 'action-required',
  PLAYER_JOINED = 'player-joined',
  PLAYER_LEFT = 'player-left',
  HAND_COMPLETE = 'hand-complete',
  TIMER_TICK = 'timer-tick',
  ERROR = 'error',
}

// ─── Client → Server payloads ────────────────────────────────────────────────

export interface JoinTablePayload {
  displayName: string;
}

export interface SitDownPayload {
  seatNumber: number;
  chipAmount: number;
}

export interface PlayerActionPayload {
  action: PlayerAction;
  amount?: number;
}

export interface ChatMessageClientPayload {
  message: string;
}

// ─── Server → Client payloads ────────────────────────────────────────────────

export interface TableStatePayload {
  tableId: string;
  tableName: string;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  minBuyIn: number;
  maxBuyIn: number;
  phase: GamePhase;
  players: Player[];
  spectatorCount: number;
}

export interface GameStateUpdatePayload {
  gameState: GameState;
}

export interface ActionRequiredPayload {
  playerId: string;
  validActions: PlayerAction[];
  minBet: number;
  maxBet: number;
  /** Seconds the player has to act before being auto-folded */
  timeLimit: number;
}

export interface PlayerJoinedPayload {
  player: Player;
}

export interface PlayerLeftPayload {
  playerId: string;
  displayName: string;
}

export interface HandCompletePayload {
  /** One or more winning player IDs */
  winners: string[];
  /** Map of playerId → chips won */
  amounts: Record<string, number>;
  /** Map of playerId → hand description (only players who reached showdown) */
  handDescriptions: Record<string, string>;
}

export interface TimerTickPayload {
  playerId: string;
  remainingSeconds: number;
}

export interface ErrorPayload {
  code: string;
  message: string;
}

export interface ChatMessageServerPayload {
  displayName: string;
  message: string;
  timestamp: number;
}
