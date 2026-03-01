# CLAUDE.md — Online Poker App

## Project Overview
A full-stack real-time multiplayer online poker web application built with TypeScript
throughout. Functionally similar to pokernow.com. No authentication — players join
tables with just a display name stored in localStorage.

---

## Monorepo Structure
This is a Turborepo monorepo with four packages:
```
/
├── packages/
│   ├── types/       (@poker/types)   — shared TypeScript interfaces and enums
│   ├── engine/      (@poker/engine)  — pure game logic, no side effects
│   ├── server/      (@poker/server)  — Node.js backend, Express, Socket.io
│   └── web/         (@poker/web)     — React frontend, Vite, Zustand
├── CLAUDE.md
├── docker-compose.yml
├── turbo.json
└── package.json
```

---

## Tech Stack
- **Frontend:** React 18, TypeScript, Vite, Zustand, TailwindCSS, Socket.io-client
- **Backend:** Node.js, TypeScript, Express, Socket.io
- **Database:** PostgreSQL via Prisma ORM (hand history and table records only)
- **Game State:** Held entirely in server memory via a `GameManager` class (Map objects)
- **Monorepo:** Turborepo
- **Testing:** Jest for game engine
- **Sound:** Howler.js
- **Animations:** Framer Motion

---

## Key Architecture Decisions
- **No Redis.** All live game state lives in memory on the server. On server restart,
  in-progress hands are lost — this is acceptable.
- **No authentication.** Players enter a display name on first visit. It is stored in
  localStorage. No accounts, no passwords, no JWT.
- **Game logic is pure.** The engine package has no I/O, no database calls, no socket
  calls. Every function is pure and unit tested.
- **Server is authoritative.** All game logic runs server-side. The client only renders
  state and sends player actions. Never trust the client.
- **Hole cards are filtered per-socket.** When emitting game state updates, the server
  filters out opponents' hole cards before sending to each individual socket.

---

## Shared Types (`@poker/types`)
```typescript
type Suit = 'hearts' | 'diamonds' | 'clubs' | 'spades'
type Rank = '2'|'3'|'4'|'5'|'6'|'7'|'8'|'9'|'10'|'J'|'Q'|'K'|'A'

interface Card { suit: Suit; rank: Rank }

interface Player {
  id: string
  displayName: string
  seatNumber: number
  chipStack: number
  isActive: boolean
  isFolded: boolean
  isAllIn: boolean
  cards?: Card[]
}

interface GameState {
  tableId: string
  phase: GamePhase
  players: Player[]
  pot: number
  sidePots: SidePot[]
  communityCards: Card[]
  currentTurn: string        // playerId
  dealerSeat: number
  smallBlindSeat: number
  bigBlindSeat: number
  lastAction?: PlayerAction
  minBet: number
  currentBet: number
}

enum GamePhase { WAITING, PREFLOP, FLOP, TURN, RIVER, SHOWDOWN }
enum PlayerAction { FOLD, CHECK, CALL, RAISE, ALL_IN }
```

All socket event name constants should live in a `SocketEvents` enum in this package.

---

## Game Engine (`@poker/engine`)

All functions are pure — no side effects, no I/O.

### Deck
- `createDeck()` — returns a freshly shuffled 52-card deck
- `dealCards(deck, count)` — returns `{ cards, remainingDeck }`

### Hand Evaluation
- Use the `pokersolver` npm library
- `evaluateHand(holeCards, communityCards)` — returns hand rank and description
- `determineWinner(players, communityCards)` — returns winner(s), handles ties

### Game State Machine
- `initializeGame(players, blinds)` — fresh hand setup, assigns dealer/blinds, deals hole cards
- `processAction(gameState, playerId, action, amount?)` — validates and applies action, returns new game state
- `advancePhase(gameState)` — advances PREFLOP→FLOP→TURN→RIVER→SHOWDOWN, deals community cards
- `calculateSidePots(players)` — correctly handles all-in side pot calculation
- `resolvePots(gameState)` — distributes chips to winner(s) at showdown

### Validation
- `validateAction(gameState, playerId, action, amount?)` — returns `{ valid: boolean, reason?: string }`
- Must enforce: acting out of turn, invalid bet amounts, insufficient chips, illegal actions per phase

---

## Backend (`@poker/server`)

### GameManager Class
Central class that manages all active tables in memory:
```typescript
class GameManager {
  private tables: Map<string, TableState>
  
  // TableState holds:
  // - GameState (current hand)
  // - deck (remaining cards for current hand)
  // - actionTimer (NodeJS.Timeout for turn expiry)
  // - players map of socketId → Player
  // - spectators set of socketIds
}
```

### Database Schema (Prisma / PostgreSQL)
```prisma
model Table {
  id          String        @id @default(uuid())
  name        String
  maxPlayers  Int
  smallBlind  Int
  bigBlind    Int
  minBuyIn    Int
  maxBuyIn    Int
  createdAt   DateTime      @default(now())
  hands       HandHistory[]
}

model HandHistory {
  id          String   @id @default(uuid())
  tableId     String
  table       Table    @relation(fields: [tableId], references: [id])
  handNumber  Int
  snapshots   Json     // array of GameState snapshots, one per action
  winnerName  String
  potAmount   Int
  createdAt   DateTime @default(now())
}
```

### REST Endpoints
```
GET  /tables         — list all tables with current player counts
POST /tables         — create a new table
GET  /tables/:id     — get table details
```

### Socket Events

**Client → Server:**
```
join-table       { displayName }              join table room as spectator
sit-down         { seatNumber, chipAmount }   take a seat
stand-up                                      return to spectator
leave-table                                   leave entirely
player-action    { action, amount? }          game action
start-game                                    start hand (any seated player, 2+ seated)
chat-message     { message }                  send chat
```

**Server → Client:**
```
table-state        full table state on join
game-state-update  updated game state (hole cards filtered per socket)
action-required    { playerId, validActions, minBet, maxBet, timeLimit }
player-joined      a new player joined
player-left        a player left
hand-complete      { winners, amounts, handDescriptions }
chat-message       { displayName, message, timestamp }
error              { code, message }
```

### Action Timer
- 30 seconds per turn (configurable per table)
- Implemented as a server-side `setTimeout` inside `GameManager`
- On expiry: auto-fold the player
- Emit a `timer-tick` event to the table room every second with remaining time

### Security Rules
- Never emit opponents' hole cards — filter game state individually per socket before emitting
- Validate every action server-side with the engine before applying
- Confirm it is the player's turn before processing any action
- Confirm player has sufficient chips before processing bets
- Rate limit socket events

---

## Frontend (`@poker/web`)

### Routes
```
/          landing page — enter display name
/lobby     table list and create table
/table/:id poker table
```

### Display Name Flow
- On first visit, show a modal or landing form asking for a display name
- Store in localStorage under key `poker_display_name`
- Include in every `join-table` socket emission

### Components
- `PokerTable` — full table layout in CSS/SVG, oval seat arrangement, community cards, pot
- `PlayerSeat` — avatar, name, chip stack, hole cards, bet amount, turn indicator, status badges
- `ActionPanel` — fold/check/call/raise buttons, raise slider, quick-bet buttons, countdown timer
- `CommunityCards` — 5 card slots, cards animate in per phase with flip animation
- `PotDisplay` — main pot and side pots
- `ChatBox` — collapsible chat panel
- `Lobby` — filterable table list
- `CreateTableModal` — form for table name, blinds, buy-in range, max players

### Zustand Stores
```
useGameStore   gameState, myHand, tableInfo, myPlayerId
useUIStore     displayName, isChatOpen, actionPanelVisible, selectedSeat
useChatStore   messages
```

### Socket Management
- Connect on `/table/:id` mount, disconnect on unmount
- On reconnect: re-emit `join-table` with same displayName, request full state sync
- Show a connection status indicator in the UI

---

## Game Flow
1. Player enters display name on landing page
2. Player browses lobby, creates or joins a table
3. Player clicks empty seat, enters buy-in amount
4. Any seated player can start the game when 2+ are seated
5. Server deals hole cards, posts blinds, begins preflop betting
6. Betting moves clockwise — each player calls, raises, or folds
7. Preflop closes → flop dealt (3 community cards)
8. Flop betting round
9. Turn dealt, betting round
10. River dealt, final betting round
11. Showdown — remaining players reveal cards, winner(s) determined by engine
12. Chips distributed, hand saved to PostgreSQL
13. 5 second pause, new hand starts automatically
14. Players may join, leave, or sit out between hands

---

## Additional Features
- **Hand Replayer:** step through saved hand history action by action
- **Rabbit Hunting:** folded player can request to see what cards would have come
- **Chat:** table chat with basic profanity filter
- **Sound Effects:** card dealing, chip clinking, actions — use Howler.js
- **Responsive:** mobile-friendly with touch controls
- **Keyboard Shortcuts:** F = fold, C = check/call, R = raise

---

## Code Standards
- Strict TypeScript throughout — zero `any` types
- All engine functions must have Jest unit tests
- ESLint + Prettier configured at monorepo root
- All environment variables in `.env`, with `.env.example` committed
- Docker Compose runs PostgreSQL only

## Common Commands
```bash
pnpm install          # install all dependencies
pnpm dev              # run all packages in dev mode via Turborepo
pnpm test             # run all tests
pnpm build            # build all packages
docker-compose up -d  # start PostgreSQL
```

---

## Build Order
Always follow this order. Do not start a phase until the previous is complete and tested.

1. Monorepo scaffold (Turborepo, root config, package.json files)
2. `@poker/types` — all shared interfaces and enums
3. `@poker/engine` — full game logic with passing Jest tests
4. `@poker/server` — REST API, GameManager, Socket.io layer
5. `@poker/web` — frontend, built last

**Do not begin frontend work until the engine is fully tested and the backend socket layer is working.**
