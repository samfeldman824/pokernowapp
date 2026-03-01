import { v4 as uuidv4 } from 'uuid';
import type { Server, Socket } from 'socket.io';
import {
  Card,
  GamePhase,
  GameState,
  Player,
  PlayerAction,
  SocketEvents,
  ActionRequiredPayload,
  HandCompletePayload,
  TableStatePayload,
  TimerTickPayload,
} from '@poker/types';
import {
  initializeGame,
  processAction,
  advancePhase,
  validateAction,
  isBettingRoundComplete,
  getNonFoldedPlayers,
  resolvePots,
  determineWinner,
} from '@poker/engine';
import prisma from './prisma';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TableConfig {
  tableId: string;
  tableName: string;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  minBuyIn: number;
  maxBuyIn: number;
  createdAt: Date;
  actionTimeLimit: number; // seconds per turn
}

interface TableState {
  config: TableConfig;
  gameState: GameState;
  deck: Card[];
  actionTimer: ReturnType<typeof setTimeout> | null;
  timerInterval: ReturnType<typeof setInterval> | null;
  timerRemaining: number; // seconds remaining
  socketToPlayer: Map<string, string>; // socketId → playerId
  playerToSocket: Map<string, string>; // playerId → socketId
  spectators: Set<string>; // socketIds of non-seated connections
  handNumber: number;
  previousDealerSeat: number | undefined;
  snapshots: GameState[]; // accumulated for the current hand's history
}

// ─── Rate limiter ─────────────────────────────────────────────────────────────

class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  /** Returns true if the event should be allowed, false if rate-limited. */
  allow(socketId: string, maxPerWindow = 15, windowMs = 1000): boolean {
    const now = Date.now();
    const entry = this.windows.get(socketId);

    if (!entry || now >= entry.resetAt) {
      this.windows.set(socketId, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= maxPerWindow) return false;
    entry.count++;
    return true;
  }

  remove(socketId: string): void {
    this.windows.delete(socketId);
  }
}

// ─── GameManager ─────────────────────────────────────────────────────────────

export class GameManager {
  private tables = new Map<string, TableState>();
  private rateLimiter = new RateLimiter();

  // ── Table lifecycle ───────────────────────────────────────────────────────

  createTable(config: TableConfig): void {
    const initialGameState: GameState = {
      tableId: config.tableId,
      phase: GamePhase.WAITING,
      players: [],
      pot: 0,
      sidePots: [],
      communityCards: [],
      currentTurn: '',
      dealerSeat: -1,
      smallBlindSeat: -1,
      bigBlindSeat: -1,
      minBet: config.bigBlind,
      currentBet: 0,
      handNumber: 0,
      bigBlind: config.bigBlind,
      playersToAct: [],
    };

    this.tables.set(config.tableId, {
      config,
      gameState: initialGameState,
      deck: [],
      actionTimer: null,
      timerInterval: null,
      timerRemaining: config.actionTimeLimit,
      socketToPlayer: new Map(),
      playerToSocket: new Map(),
      spectators: new Set(),
      handNumber: 0,
      previousDealerSeat: undefined,
      snapshots: [],
    });
  }

  getTable(tableId: string): TableState | undefined {
    return this.tables.get(tableId);
  }

  getAllTableConfigs(): TableConfig[] {
    return [...this.tables.values()].map((t) => t.config);
  }

  getTableSummary(tableId: string): { seatedCount: number; connectionCount: number } | undefined {
    const table = this.tables.get(tableId);
    if (!table) return undefined;
    const seated = table.gameState.players.filter((p) => p.isActive).length;
    const connections = table.socketToPlayer.size + table.spectators.size;
    return { seatedCount: seated, connectionCount: connections };
  }

  // ── Connection management ─────────────────────────────────────────────────

  /** Add a socket as spectator; returns the current table state to send. */
  joinTableAsSpectator(tableId: string, socketId: string): TableStatePayload | null {
    const table = this.tables.get(tableId);
    if (!table) return null;

    table.spectators.add(socketId);
    return this.buildTableStatePayload(table);
  }

  /** Remove a socket (disconnect or leave). Cleans up player seat if present. */
  removeSocket(tableId: string, socketId: string, io: Server): void {
    const table = this.tables.get(tableId);
    if (!table) return;

    const playerId = table.socketToPlayer.get(socketId);
    if (playerId) {
      this.standUpPlayer(table, socketId, playerId, io);
    } else {
      table.spectators.delete(socketId);
    }

    this.rateLimiter.remove(socketId);
  }

  /** Move a spectator socket to a seat. Returns error string on failure, null on success. */
  sitDown(
    tableId: string,
    socketId: string,
    seatNumber: number,
    chipAmount: number
  ): string | null {
    const table = this.tables.get(tableId);
    if (!table) return 'Table not found';

    if (seatNumber < 1 || seatNumber > table.config.maxPlayers) {
      return `Seat must be between 1 and ${table.config.maxPlayers}`;
    }
    if (chipAmount < table.config.minBuyIn || chipAmount > table.config.maxBuyIn) {
      return `Buy-in must be between ${table.config.minBuyIn} and ${table.config.maxBuyIn}`;
    }
    if (table.socketToPlayer.has(socketId)) {
      return 'You are already seated';
    }
    const seatTaken = table.gameState.players.some(
      (p) => p.isActive && p.seatNumber === seatNumber
    );
    if (seatTaken) return 'Seat is already taken';

    // If a hand is in progress, reject — player must wait for next hand
    if (table.gameState.phase !== GamePhase.WAITING) {
      return 'Cannot sit down during an active hand — please wait for the next hand';
    }

    const playerId = uuidv4();
    // We need a display name — it should be passed in; use placeholder for now
    // (actual displayName passed by caller via sitDown overloaded param)
    const displayName = (table as unknown as { _pendingDisplayName?: string })
      ._pendingDisplayName ?? 'Player';

    const player: Player = {
      id: playerId,
      displayName,
      seatNumber,
      chipStack: chipAmount,
      isActive: true,
      isFolded: false,
      isAllIn: false,
      currentBet: 0,
      totalContribution: 0,
    };

    table.gameState = {
      ...table.gameState,
      players: [...table.gameState.players, player],
    };

    table.socketToPlayer.set(socketId, playerId);
    table.playerToSocket.set(playerId, socketId);
    table.spectators.delete(socketId);

    return null;
  }

  /**
   * Extended sit-down that also accepts a display name.
   * This is the real entry point used by the socket handler.
   */
  sitDownWithName(
    tableId: string,
    socketId: string,
    displayName: string,
    seatNumber: number,
    chipAmount: number
  ): { error: string | null; player: Player | null } {
    const table = this.tables.get(tableId);
    if (!table) return { error: 'Table not found', player: null };

    if (seatNumber < 1 || seatNumber > table.config.maxPlayers) {
      return { error: `Seat must be between 1 and ${table.config.maxPlayers}`, player: null };
    }
    if (chipAmount < table.config.minBuyIn || chipAmount > table.config.maxBuyIn) {
      return {
        error: `Buy-in must be between ${table.config.minBuyIn} and ${table.config.maxBuyIn}`,
        player: null,
      };
    }
    if (table.socketToPlayer.has(socketId)) {
      return { error: 'You are already seated', player: null };
    }
    const seatTaken = table.gameState.players.some(
      (p) => p.isActive && p.seatNumber === seatNumber
    );
    if (seatTaken) return { error: 'Seat is already taken', player: null };

    if (table.gameState.phase !== GamePhase.WAITING) {
      return {
        error: 'Cannot sit down during an active hand — please wait for the next hand',
        player: null,
      };
    }

    const playerId = uuidv4();
    const player: Player = {
      id: playerId,
      displayName: displayName.slice(0, 30).trim() || 'Player',
      seatNumber,
      chipStack: chipAmount,
      isActive: true,
      isFolded: false,
      isAllIn: false,
      currentBet: 0,
      totalContribution: 0,
    };

    table.gameState = {
      ...table.gameState,
      players: [...table.gameState.players, player],
    };

    table.socketToPlayer.set(socketId, playerId);
    table.playerToSocket.set(playerId, socketId);
    table.spectators.delete(socketId);

    return { error: null, player };
  }

  /** Stand a player up from their seat (returns to spectator). */
  standUp(tableId: string, socketId: string, io: Server): string | null {
    const table = this.tables.get(tableId);
    if (!table) return 'Table not found';

    const playerId = table.socketToPlayer.get(socketId);
    if (!playerId) return 'You are not seated';

    if (table.gameState.phase !== GamePhase.WAITING) {
      return 'Cannot stand up during an active hand';
    }

    this.standUpPlayer(table, socketId, playerId, io);
    return null;
  }

  // ── Game flow ─────────────────────────────────────────────────────────────

  /** Start a new hand. Returns error string or null. */
  startGame(tableId: string, socketId: string): string | null {
    const table = this.tables.get(tableId);
    if (!table) return 'Table not found';

    if (table.gameState.phase !== GamePhase.WAITING) {
      return 'A hand is already in progress';
    }

    const seatedPlayers = table.gameState.players.filter((p) => p.isActive);
    if (seatedPlayers.length < 2) {
      return 'Need at least 2 seated players to start';
    }

    // Requesting socket must be seated
    const requesterId = table.socketToPlayer.get(socketId);
    if (!requesterId) return 'Only seated players can start the game';

    const handNumber = table.handNumber + 1;
    table.handNumber = handNumber;

    const { gameState, deck } = initializeGame(
      tableId,
      seatedPlayers,
      { small: table.config.smallBlind, big: table.config.bigBlind },
      handNumber,
      table.previousDealerSeat
    );

    table.gameState = gameState;
    table.deck = deck;
    table.snapshots = [{ ...gameState }];

    return null;
  }

  /** Process a player action. Returns error string or null. */
  processPlayerAction(
    tableId: string,
    socketId: string,
    action: PlayerAction,
    amount: number | undefined,
    io: Server
  ): string | null {
    const table = this.tables.get(tableId);
    if (!table) return 'Table not found';

    if (!this.rateLimiter.allow(socketId)) {
      return 'Too many actions — slow down';
    }

    const playerId = table.socketToPlayer.get(socketId);
    if (!playerId) return 'You are not seated at this table';

    // Security: confirm it is this player's turn
    if (table.gameState.currentTurn !== playerId) {
      return 'It is not your turn to act';
    }

    // Validate via engine before applying
    const validation = validateAction(table.gameState, playerId, action, amount);
    if (!validation.valid) {
      return validation.reason ?? 'Invalid action';
    }

    // Apply the action
    let newState: GameState;
    try {
      newState = processAction(table.gameState, playerId, action, amount);
    } catch (err) {
      return err instanceof Error ? err.message : 'Failed to process action';
    }

    // Snapshot after each action
    table.gameState = newState;
    table.snapshots.push({ ...newState });

    // Clear the current turn timer — post-action handling will restart it if needed
    this.clearActionTimer(tableId);

    // Handle game flow after action
    this.handlePostAction(tableId, io);

    return null;
  }

  // ── Rate limit check for non-action events ────────────────────────────────

  checkRateLimit(socketId: string): boolean {
    return this.rateLimiter.allow(socketId);
  }

  // ── Helpers used by socket handler ───────────────────────────────────────

  getPlayerIdForSocket(tableId: string, socketId: string): string | undefined {
    return this.tables.get(tableId)?.socketToPlayer.get(socketId);
  }

  buildTableStatePayload(table: TableState): TableStatePayload {
    return {
      tableId: table.config.tableId,
      tableName: table.config.tableName,
      maxPlayers: table.config.maxPlayers,
      smallBlind: table.config.smallBlind,
      bigBlind: table.config.bigBlind,
      minBuyIn: table.config.minBuyIn,
      maxBuyIn: table.config.maxBuyIn,
      phase: table.gameState.phase,
      players: table.gameState.players.map((p) => ({ ...p, cards: undefined })),
      spectatorCount: table.spectators.size,
    };
  }

  // ── Emit helpers ──────────────────────────────────────────────────────────

  /** Emit a personalized game-state-update to every socket in the table room. */
  emitGameStateToAll(tableId: string, io: Server): void {
    const table = this.tables.get(tableId);
    if (!table) return;

    const allSockets = [
      ...table.socketToPlayer.keys(),
      ...table.spectators,
    ];

    for (const socketId of allSockets) {
      const sock = io.sockets.sockets.get(socketId);
      if (!sock) continue;
      const myPlayerId = table.socketToPlayer.get(socketId);
      const filtered = filterGameState(table.gameState, myPlayerId);
      sock.emit(SocketEvents.GAME_STATE_UPDATE, { gameState: filtered });
    }
  }

  /** Emit action-required to the player whose turn it is. */
  emitActionRequired(tableId: string, io: Server): void {
    const table = this.tables.get(tableId);
    if (!table || !table.gameState.currentTurn) return;

    const playerId = table.gameState.currentTurn;
    const socketId = table.playerToSocket.get(playerId);
    if (!socketId) return;

    const sock = io.sockets.sockets.get(socketId);
    if (!sock) return;

    const player = table.gameState.players.find((p) => p.id === playerId);
    if (!player) return;

    const payload: ActionRequiredPayload = {
      playerId,
      validActions: getValidActions(table.gameState, player),
      minBet: table.gameState.minBet,
      maxBet: player.chipStack,
      timeLimit: table.config.actionTimeLimit,
    };
    sock.emit(SocketEvents.ACTION_REQUIRED, payload);
  }

  // ── Action timer ──────────────────────────────────────────────────────────

  startActionTimer(tableId: string, io: Server): void {
    const table = this.tables.get(tableId);
    if (!table || !table.gameState.currentTurn) return;

    this.clearActionTimer(tableId);
    table.timerRemaining = table.config.actionTimeLimit;

    const playerId = table.gameState.currentTurn;

    // Tick every second
    table.timerInterval = setInterval(() => {
      const t = this.tables.get(tableId);
      if (!t) return;

      t.timerRemaining--;
      const tick: TimerTickPayload = {
        playerId,
        remainingSeconds: t.timerRemaining,
      };
      io.to(tableId).emit(SocketEvents.TIMER_TICK, tick);

      if (t.timerRemaining <= 0) {
        this.clearActionTimer(tableId);
      }
    }, 1000);

    // Auto-fold on expiry
    table.actionTimer = setTimeout(() => {
      const t = this.tables.get(tableId);
      if (!t || t.gameState.currentTurn !== playerId) return;

      this.clearActionTimer(tableId);

      // Auto-fold the player
      try {
        const newState = processAction(t.gameState, playerId, PlayerAction.FOLD);
        t.gameState = newState;
        t.snapshots.push({ ...newState });
        this.handlePostAction(tableId, io);
      } catch {
        // If fold fails (shouldn't), just move on
      }
    }, table.config.actionTimeLimit * 1000);
  }

  clearActionTimer(tableId: string): void {
    const table = this.tables.get(tableId);
    if (!table) return;
    if (table.actionTimer) {
      clearTimeout(table.actionTimer);
      table.actionTimer = null;
    }
    if (table.timerInterval) {
      clearInterval(table.timerInterval);
      table.timerInterval = null;
    }
  }

  // ── Post-action game flow ─────────────────────────────────────────────────

  private handlePostAction(tableId: string, io: Server): void {
    const table = this.tables.get(tableId);
    if (!table) return;

    // If only one non-folded player remains, they win by default
    const nonFolded = getNonFoldedPlayers(table.gameState);
    if (nonFolded.length <= 1) {
      this.endHand(tableId, io, false);
      return;
    }

    // Advance through phases while the betting round is complete
    while (
      isBettingRoundComplete(table.gameState) &&
      table.gameState.phase !== GamePhase.SHOWDOWN
    ) {
      const result = advancePhase(table.gameState, table.deck);
      table.gameState = result.gameState;
      table.deck = result.deck;
      table.snapshots.push({ ...table.gameState });

      // Re-check after advancing
      const remaining = getNonFoldedPlayers(table.gameState);
      if (remaining.length <= 1) {
        this.endHand(tableId, io, false);
        return;
      }
    }

    if (table.gameState.phase === GamePhase.SHOWDOWN) {
      this.endHand(tableId, io, true);
      return;
    }

    // Emit updated state and prompt for next action
    this.emitGameStateToAll(tableId, io);
    this.emitActionRequired(tableId, io);
    this.startActionTimer(tableId, io);
  }

  private endHand(tableId: string, io: Server, isShowdown: boolean): void {
    const table = this.tables.get(tableId);
    if (!table) return;

    this.clearActionTimer(tableId);

    // Move to showdown phase for state consistency
    if (table.gameState.phase !== GamePhase.SHOWDOWN) {
      table.gameState = { ...table.gameState, phase: GamePhase.SHOWDOWN };
    }

    // Resolve pots (distribute chips to winner(s))
    const resolvedState = resolvePots(table.gameState);
    table.gameState = resolvedState;
    table.previousDealerSeat = resolvedState.dealerSeat;

    // Build hand descriptions (only for players who reached showdown with cards)
    const handDescriptions: Record<string, string> = {};
    if (isShowdown) {
      const nonFolded = getNonFoldedPlayers(resolvedState);
      if (nonFolded.length >= 2) {
        try {
          const result = determineWinner(nonFolded, resolvedState.communityCards);
          Object.assign(handDescriptions, result.handDescriptions);
        } catch {
          // determineWinner may fail if cards are missing; proceed without descriptions
        }
      }
    }

    // Compute per-player winnings (chip gain vs pre-hand stack)
    const amounts: Record<string, number> = {};
    const winners: string[] = [];
    for (const player of resolvedState.players) {
      const original = table.gameState.players.find((p) => p.id === player.id);
      const gained = player.chipStack - (original?.chipStack ?? player.chipStack);
      if (gained > 0) {
        amounts[player.id] = gained;
        winners.push(player.id);
      }
    }

    // If no winner detected (edge case), fall back to non-folded player
    if (winners.length === 0) {
      const nonFolded = getNonFoldedPlayers(resolvedState);
      for (const p of nonFolded) {
        winners.push(p.id);
        amounts[p.id] = 0;
      }
    }

    const payload: HandCompletePayload = { winners, amounts, handDescriptions };

    // Emit final resolved state first (cards visible at showdown), then hand-complete
    this.emitGameStateToAll(tableId, io);
    io.to(tableId).emit(SocketEvents.HAND_COMPLETE, payload);

    // Persist the hand to PostgreSQL (fire-and-forget)
    this.persistHand(table, resolvedState, winners).catch((err) =>
      console.error('[GameManager] Failed to persist hand:', err)
    );

    // Reset game state to WAITING after 5 seconds; auto-start if 2+ seated
    setTimeout(() => {
      const t = this.tables.get(tableId);
      if (!t) return;

      // Update chip stacks and reset per-hand fields; remove busted players
      t.gameState = {
        ...resolvedState,
        phase: GamePhase.WAITING,
        pot: 0,
        sidePots: [],
        communityCards: [],
        currentTurn: '',
        currentBet: 0,
        minBet: t.config.bigBlind,
        playersToAct: [],
        handNumber: t.handNumber,
        players: resolvedState.players
          .filter((p) => p.chipStack > 0) // remove busted players
          .map((p) => ({
            ...p,
            isFolded: false,
            isAllIn: false,
            cards: undefined,
            currentBet: 0,
            totalContribution: 0,
          })),
      };
      t.deck = [];
      t.snapshots = [];

      // Auto-start if still 2+ seated
      const seated = t.gameState.players.filter((p) => p.isActive);
      if (seated.length >= 2) {
        const handNum = t.handNumber + 1;
        t.handNumber = handNum;
        try {
          const { gameState, deck } = initializeGame(
            tableId,
            seated,
            { small: t.config.smallBlind, big: t.config.bigBlind },
            handNum,
            t.previousDealerSeat
          );
          t.gameState = gameState;
          t.deck = deck;
          t.snapshots = [{ ...gameState }];
        } catch (err) {
          console.error('[GameManager] Auto-start failed:', err);
          return;
        }
      }

      this.emitGameStateToAll(tableId, io);

      if (t.gameState.phase !== GamePhase.WAITING) {
        this.emitActionRequired(tableId, io);
        this.startActionTimer(tableId, io);
      }
    }, 5000);
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private standUpPlayer(
    table: TableState,
    socketId: string,
    playerId: string,
    io: Server
  ): void {
    // Remove from seat
    table.gameState = {
      ...table.gameState,
      players: table.gameState.players.filter((p) => p.id !== playerId),
    };
    table.socketToPlayer.delete(socketId);
    table.playerToSocket.delete(playerId);
    table.spectators.add(socketId);

    // Notify room
    const leftPlayer = table.gameState.players.find((p) => p.id === playerId);
    io.to(table.config.tableId).emit(SocketEvents.PLAYER_LEFT, {
      playerId,
      displayName: leftPlayer?.displayName ?? '',
    });
  }

  private async persistHand(
    table: TableState,
    finalState: GameState,
    winners: string[]
  ): Promise<void> {
    const winnerNames = winners
      .map((id) => finalState.players.find((p) => p.id === id)?.displayName ?? id)
      .join(', ');

    const totalPot = finalState.players.reduce((sum, p) => sum + p.totalContribution, 0);

    await prisma.handHistory.create({
      data: {
        tableId: table.config.tableId,
        handNumber: table.handNumber,
        snapshots: table.snapshots as unknown as object[],
        winnerName: winnerNames,
        potAmount: totalPot > 0 ? totalPot : finalState.pot,
      },
    });
  }
}

// ─── Pure helpers ─────────────────────────────────────────────────────────────

/** Strip opponents' hole cards from a game state for a specific viewer. */
export function filterGameState(
  gameState: GameState,
  myPlayerId: string | undefined
): GameState {
  return {
    ...gameState,
    players: gameState.players.map((p) =>
      p.id === myPlayerId ? p : { ...p, cards: undefined }
    ),
  };
}

/** Determine which actions are currently legal for a player. */
function getValidActions(gameState: GameState, player: Player): PlayerAction[] {
  const callAmount = Math.max(gameState.currentBet - player.currentBet, 0);
  const actions: PlayerAction[] = [PlayerAction.FOLD];

  if (callAmount === 0) {
    actions.push(PlayerAction.CHECK);
  } else if (player.chipStack > 0) {
    actions.push(PlayerAction.CALL);
  }

  // Can raise only if chips cover the full call + at least minBet
  const minRaiseTotal = callAmount + gameState.minBet;
  if (player.chipStack > callAmount && player.chipStack >= minRaiseTotal) {
    actions.push(PlayerAction.RAISE);
  }

  if (player.chipStack > 0) {
    actions.push(PlayerAction.ALL_IN);
  }

  return actions;
}
