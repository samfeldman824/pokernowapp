import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import prisma from './prisma';
import { GameManager, TableConfig } from './gameManager';
import { createTablesRouter } from './routes/tables';
import { setupSocketHandlers } from './socket/handlers';

const PORT = parseInt(process.env.PORT ?? '8080', 10);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? 'http://localhost:3000';

// ─── Express setup ────────────────────────────────────────────────────────────

const app = express();
app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
app.use(express.json());

// Health check
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ─── GameManager ──────────────────────────────────────────────────────────────

const gameManager = new GameManager();

// ─── REST routes ──────────────────────────────────────────────────────────────

app.use('/tables', createTablesRouter(gameManager));

// ─── HTTP + Socket.io server ──────────────────────────────────────────────────

const httpServer = http.createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: CLIENT_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  path: '/socket.io',
});

setupSocketHandlers(io, gameManager);

// ─── Bootstrap ───────────────────────────────────────────────────────────────

async function bootstrap(): Promise<void> {
  // Verify database connection
  await prisma.$connect();
  console.log('[Server] Database connected');

  // Load all existing tables from PostgreSQL into GameManager memory
  const tables = await prisma.table.findMany();
  console.log(`[Server] Loading ${tables.length} table(s) into memory`);
  for (const t of tables) {
    const config: TableConfig = {
      tableId: t.id,
      tableName: t.name,
      maxPlayers: t.maxPlayers,
      smallBlind: t.smallBlind,
      bigBlind: t.bigBlind,
      minBuyIn: t.minBuyIn,
      maxBuyIn: t.maxBuyIn,
      createdAt: t.createdAt,
      actionTimeLimit: 30,
    };
    gameManager.createTable(config);
  }

  httpServer.listen(PORT, () => {
    console.log(`[Server] Listening on http://localhost:${PORT}`);
    console.log(`[Server] Socket.io ready`);
  });
}

bootstrap().catch((err) => {
  console.error('[Server] Failed to start:', err);
  process.exit(1);
});
