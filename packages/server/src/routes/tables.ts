import { Router, Request, Response } from 'express';
import { GameManager } from '../gameManager';
import prisma from '../prisma';
import { CreateTablePayload, TableInfo } from '@poker/types';

export function createTablesRouter(gameManager: GameManager): Router {
  const router = Router();

  // GET /tables — list all tables with current player counts
  router.get('/', async (_req: Request, res: Response) => {
    try {
      const dbTables = await prisma.table.findMany({ orderBy: { createdAt: 'desc' } });

      const tables: TableInfo[] = dbTables.map((t) => {
        const summary = gameManager.getTableSummary(t.id);
        return {
          id: t.id,
          name: t.name,
          maxPlayers: t.maxPlayers,
          smallBlind: t.smallBlind,
          bigBlind: t.bigBlind,
          minBuyIn: t.minBuyIn,
          maxBuyIn: t.maxBuyIn,
          playerCount: summary?.connectionCount ?? 0,
          seatedCount: summary?.seatedCount ?? 0,
          createdAt: t.createdAt.toISOString(),
        };
      });

      res.json(tables);
    } catch (err) {
      console.error('[GET /tables]', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // POST /tables — create a new table
  router.post('/', async (req: Request, res: Response) => {
    const body = req.body as Partial<CreateTablePayload>;

    const { name, maxPlayers, smallBlind, bigBlind, minBuyIn, maxBuyIn } = body;

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'name is required' });
    }
    if (!maxPlayers || maxPlayers < 2 || maxPlayers > 9) {
      return res.status(400).json({ error: 'maxPlayers must be between 2 and 9' });
    }
    if (!smallBlind || smallBlind <= 0) {
      return res.status(400).json({ error: 'smallBlind must be positive' });
    }
    if (!bigBlind || bigBlind <= smallBlind) {
      return res.status(400).json({ error: 'bigBlind must be greater than smallBlind' });
    }
    if (!minBuyIn || minBuyIn < bigBlind) {
      return res.status(400).json({ error: 'minBuyIn must be at least bigBlind' });
    }
    if (!maxBuyIn || maxBuyIn < minBuyIn) {
      return res.status(400).json({ error: 'maxBuyIn must be at least minBuyIn' });
    }

    try {
      const dbTable = await prisma.table.create({
        data: {
          name: name.trim().slice(0, 60),
          maxPlayers,
          smallBlind,
          bigBlind,
          minBuyIn,
          maxBuyIn,
        },
      });

      // Register in GameManager
      gameManager.createTable({
        tableId: dbTable.id,
        tableName: dbTable.name,
        maxPlayers: dbTable.maxPlayers,
        smallBlind: dbTable.smallBlind,
        bigBlind: dbTable.bigBlind,
        minBuyIn: dbTable.minBuyIn,
        maxBuyIn: dbTable.maxBuyIn,
        createdAt: dbTable.createdAt,
        actionTimeLimit: 30,
      });

      const tableInfo: TableInfo = {
        id: dbTable.id,
        name: dbTable.name,
        maxPlayers: dbTable.maxPlayers,
        smallBlind: dbTable.smallBlind,
        bigBlind: dbTable.bigBlind,
        minBuyIn: dbTable.minBuyIn,
        maxBuyIn: dbTable.maxBuyIn,
        playerCount: 0,
        seatedCount: 0,
        createdAt: dbTable.createdAt.toISOString(),
      };

      return res.status(201).json(tableInfo);
    } catch (err) {
      console.error('[POST /tables]', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  // GET /tables/:id — get table details
  router.get('/:id', async (req: Request, res: Response) => {
    const { id } = req.params;
    try {
      const dbTable = await prisma.table.findUnique({ where: { id } });
      if (!dbTable) return res.status(404).json({ error: 'Table not found' });

      const summary = gameManager.getTableSummary(id);
      const tableInfo: TableInfo = {
        id: dbTable.id,
        name: dbTable.name,
        maxPlayers: dbTable.maxPlayers,
        smallBlind: dbTable.smallBlind,
        bigBlind: dbTable.bigBlind,
        minBuyIn: dbTable.minBuyIn,
        maxBuyIn: dbTable.maxBuyIn,
        playerCount: summary?.connectionCount ?? 0,
        seatedCount: summary?.seatedCount ?? 0,
        createdAt: dbTable.createdAt.toISOString(),
      };

      return res.json(tableInfo);
    } catch (err) {
      console.error('[GET /tables/:id]', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}
