// Types used by the REST API (/tables endpoints) and the lobby UI

export interface TableInfo {
  id: string;
  name: string;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  minBuyIn: number;
  maxBuyIn: number;
  /** Number of connected sockets (players + spectators) */
  playerCount: number;
  /** Number of players occupying a seat */
  seatedCount: number;
  createdAt: string; // ISO-8601
}

/** Body for POST /tables */
export interface CreateTablePayload {
  name: string;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  minBuyIn: number;
  maxBuyIn: number;
}
