import type { Server, Socket } from 'socket.io';
import {
  SocketEvents,
  JoinTablePayload,
  SitDownPayload,
  PlayerActionPayload,
  ChatMessageClientPayload,
  PlayerJoinedPayload,
  ChatMessageServerPayload,
  ErrorPayload,
  PlayerAction,
} from '@poker/types';
import { GameManager, filterGameState } from '../gameManager';
import prisma from '../prisma';

// ─── Profanity filter ─────────────────────────────────────────────────────────
// Basic word list — not exhaustive, just enough for the requirement.
const BANNED_WORDS = ['fuck', 'shit', 'asshole', 'bitch', 'cunt', 'nigger', 'faggot'];

function sanitizeChat(message: string): string {
  let result = message;
  for (const word of BANNED_WORDS) {
    const re = new RegExp(word, 'gi');
    result = result.replace(re, '*'.repeat(word.length));
  }
  return result;
}

// ─── Helper ───────────────────────────────────────────────────────────────────

function sendError(socket: Socket, code: string, message: string): void {
  const payload: ErrorPayload = { code, message };
  socket.emit(SocketEvents.ERROR, payload);
}

// ─── Main socket setup ────────────────────────────────────────────────────────

export function setupSocketHandlers(io: Server, gameManager: GameManager): void {
  io.on('connection', (socket: Socket) => {
    // tableId is passed as a query param when the client connects to /table/:id
    const tableId = socket.handshake.query.tableId as string | undefined;

    if (!tableId) {
      socket.disconnect(true);
      return;
    }

    // Verify the table exists
    const tableExists = gameManager.getTable(tableId);
    if (!tableExists) {
      sendError(socket, 'TABLE_NOT_FOUND', `Table ${tableId} does not exist`);
      socket.disconnect(true);
      return;
    }

    // ── join-table ──────────────────────────────────────────────────────────
    socket.on(SocketEvents.JOIN_TABLE, (payload: JoinTablePayload) => {
      if (!gameManager.checkRateLimit(socket.id)) {
        sendError(socket, 'RATE_LIMITED', 'Too many requests');
        return;
      }

      const displayName = (payload?.displayName ?? '').slice(0, 30).trim();
      if (!displayName) {
        sendError(socket, 'INVALID_NAME', 'Display name is required');
        return;
      }

      // Store display name on socket for later use in sit-down
      (socket as unknown as { displayName: string }).displayName = displayName;

      // Join Socket.io room
      socket.join(tableId);

      const tableState = gameManager.joinTableAsSpectator(tableId, socket.id);
      if (!tableState) {
        sendError(socket, 'TABLE_NOT_FOUND', 'Table not found');
        return;
      }

      // Send full table state to this socket
      socket.emit(SocketEvents.TABLE_STATE, tableState);

      // Send current game state (filtered — no hole cards as spectator)
      const table = gameManager.getTable(tableId)!;
      const filtered = filterGameState(table.gameState, undefined);
      socket.emit(SocketEvents.GAME_STATE_UPDATE, { gameState: filtered });
    });

    // ── sit-down ────────────────────────────────────────────────────────────
    socket.on(SocketEvents.SIT_DOWN, (payload: SitDownPayload) => {
      if (!gameManager.checkRateLimit(socket.id)) {
        sendError(socket, 'RATE_LIMITED', 'Too many requests');
        return;
      }

      const displayName =
        (socket as unknown as { displayName?: string }).displayName ?? 'Player';

      const { seatNumber, chipAmount } = payload ?? {};
      if (typeof seatNumber !== 'number' || typeof chipAmount !== 'number') {
        sendError(socket, 'INVALID_PAYLOAD', 'seatNumber and chipAmount are required');
        return;
      }

      const { error, player } = gameManager.sitDownWithName(
        tableId,
        socket.id,
        displayName,
        seatNumber,
        chipAmount
      );

      if (error) {
        sendError(socket, 'SIT_DOWN_FAILED', error);
        return;
      }

      if (!player) return;

      // Notify all players of the new arrival
      const joinedPayload: PlayerJoinedPayload = { player: { ...player, cards: undefined } };
      io.to(tableId).emit(SocketEvents.PLAYER_JOINED, joinedPayload);

      // Emit updated game state to all
      gameManager.emitGameStateToAll(tableId, io);
    });

    // ── stand-up ────────────────────────────────────────────────────────────
    socket.on(SocketEvents.STAND_UP, () => {
      if (!gameManager.checkRateLimit(socket.id)) {
        sendError(socket, 'RATE_LIMITED', 'Too many requests');
        return;
      }

      const error = gameManager.standUp(tableId, socket.id, io);
      if (error) {
        sendError(socket, 'STAND_UP_FAILED', error);
        return;
      }

      gameManager.emitGameStateToAll(tableId, io);
    });

    // ── leave-table ─────────────────────────────────────────────────────────
    socket.on(SocketEvents.LEAVE_TABLE, () => {
      gameManager.removeSocket(tableId, socket.id, io);
      socket.leave(tableId);
      gameManager.emitGameStateToAll(tableId, io);
    });

    // ── start-game ──────────────────────────────────────────────────────────
    socket.on(SocketEvents.START_GAME, () => {
      if (!gameManager.checkRateLimit(socket.id)) {
        sendError(socket, 'RATE_LIMITED', 'Too many requests');
        return;
      }

      const error = gameManager.startGame(tableId, socket.id);
      if (error) {
        sendError(socket, 'START_FAILED', error);
        return;
      }

      gameManager.emitGameStateToAll(tableId, io);
      gameManager.emitActionRequired(tableId, io);
      gameManager.startActionTimer(tableId, io);
    });

    // ── player-action ────────────────────────────────────────────────────────
    socket.on(SocketEvents.PLAYER_ACTION, (payload: PlayerActionPayload) => {
      const { action, amount } = payload ?? {};

      if (!Object.values(PlayerAction).includes(action)) {
        sendError(socket, 'INVALID_ACTION', 'Unknown action type');
        return;
      }

      const error = gameManager.processPlayerAction(
        tableId,
        socket.id,
        action,
        amount,
        io
      );

      if (error) {
        sendError(socket, 'ACTION_FAILED', error);
      }
    });

    // ── chat-message ─────────────────────────────────────────────────────────
    socket.on(SocketEvents.CHAT_MESSAGE, (payload: ChatMessageClientPayload) => {
      if (!gameManager.checkRateLimit(socket.id)) {
        sendError(socket, 'RATE_LIMITED', 'Too many requests');
        return;
      }

      const raw = (payload?.message ?? '').slice(0, 200).trim();
      if (!raw) return;

      const displayName =
        (socket as unknown as { displayName?: string }).displayName ?? 'Spectator';

      const chatPayload: ChatMessageServerPayload = {
        displayName,
        message: sanitizeChat(raw),
        timestamp: Date.now(),
      };

      io.to(tableId).emit(SocketEvents.CHAT_MESSAGE, chatPayload);
    });

    // ── disconnect ────────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      gameManager.removeSocket(tableId, socket.id, io);
      gameManager.emitGameStateToAll(tableId, io);
    });
  });
}
