import {
  getRedis,
  roomKey,
  broadcastChannel,
  publicLobbiesKey,
} from './redis';

function ensureRedis() {
  const r = getRedis();
  if (!r) throw new Error("Redis not initialized — missing credentials");
  return r;
}
import { generateFairMaze, type Maze } from './maze';

export type RoomStatus = 'waiting' | 'countdown' | 'racing' | 'finished';

export const CELL_SIZE = 30;
export const RECONNECT_GRACE_MS = 20000;
export const TEMP_WALL_MS = 5000;
export const FREEZE_MS = 3000;
export const SABOTAGE_COOLDOWN_MS = 6000;
export const SABOTAGE_MAX_USES = 3;

export const DEFAULT_MAX_PLAYERS = 8;
export const DEFAULT_MIN_PLAYERS = 2;

export interface TempWallEffect {
  key: string; // "x1,y1,x2,y2" passage between two cells
  expiresAt: number;
}

export interface FreezeEffect {
  playerId: string;
  expiresAt: number;
}

export interface SabotageEffects {
  tempWalls: TempWallEffect[];
  freezes: FreezeEffect[];
}

export interface PlayerState {
  id: string;
  name: string;
  x: number; // pixel coordinate
  y: number; // pixel coordinate
  color: string;
  ready: boolean;
  disconnectedAt: number | null;
  frozenUntil: number | null;
  lastSabotageAt: number | null;
  sabotageUsesLeft: number;
}

export interface RoomState {
  roomId: string;
  status: RoomStatus;
  host: string;
  players: Record<string, PlayerState>;
  maxPlayers: number;
  minPlayers: number;
  createdAt: number;
  updatedAt: number;
  countdownStart: number | null;
  raceStartTime: number | null;
  maze: Maze | null;
  winner: string | null;
  sabotageEffects: SabotageEffects;
}

export function newRoom(roomId: string, hostId: string, hostName: string): RoomState {
  const now = Date.now();
  const color = `hsl(${Math.floor(Math.random() * 360)}, 70%, 60%)`;
  return {
    roomId,
    status: 'waiting',
    host: hostId,
    players: {
      [hostId]: {
        id: hostId,
        name: hostName,
        x: 0,
        y: 0,
        color,
        ready: false,
        disconnectedAt: null,
        frozenUntil: null,
        lastSabotageAt: null,
        sabotageUsesLeft: SABOTAGE_MAX_USES,
      },
    },
    maxPlayers: DEFAULT_MAX_PLAYERS,
    minPlayers: DEFAULT_MIN_PLAYERS,
    createdAt: now,
    updatedAt: now,
    countdownStart: null,
    raceStartTime: null,
    maze: null,
    winner: null,
    sabotageEffects: { tempWalls: [], freezes: [] },
  };
}

/** Persist a room to Redis and update the public lobby index. */
export async function saveRoom(room: RoomState): Promise<void> {
  room.updatedAt = Date.now();
  await ensureRedis().set(roomKey(room.roomId), JSON.stringify(room));

  if (room.status === 'waiting') {
    await ensureRedis().hset(publicLobbiesKey, {
      [room.roomId]: JSON.stringify({
        playerCount: Object.keys(room.players).length,
        maxPlayers: room.maxPlayers,
        status: room.status,
      }),
    });
  } else {
    await ensureRedis().hdel(publicLobbiesKey, room.roomId);
  }
}

/** Get a room from Redis, cleaning up stale disconnections lazily. */
export async function getRoom(roomId: string): Promise<RoomState | null> {
  const raw = await ensureRedis().get<string>(roomKey(roomId));
  if (!raw) return null;
  const room = JSON.parse(raw) as RoomState;
  return cleanupStaleDisconnections(room);
}

/** Remove players who have been disconnected longer than the grace period. */
export function cleanupStaleDisconnections(room: RoomState): RoomState {
  const now = Date.now();
  let changed = false;
  for (const [pid, p] of Object.entries(room.players)) {
    if (p.disconnectedAt && now - p.disconnectedAt > RECONNECT_GRACE_MS) {
      delete room.players[pid];
      changed = true;
    }
  }
  if (changed) {
    void saveRoom(room);
  }
  return room;
}

/** Remove expired sabotage effects. Returns true if anything changed. */
export function expireEffects(room: RoomState): boolean {
  const now = Date.now();
  let changed = false;

  const activeTempWalls = room.sabotageEffects.tempWalls.filter(
    (t) => t.expiresAt > now
  );
  if (activeTempWalls.length !== room.sabotageEffects.tempWalls.length) {
    room.sabotageEffects.tempWalls = activeTempWalls;
    changed = true;
  }

  const activeFreezes = room.sabotageEffects.freezes.filter(
    (f) => f.expiresAt > now
  );
  if (activeFreezes.length !== room.sabotageEffects.freezes.length) {
    room.sabotageEffects.freezes = activeFreezes;
    changed = true;
  }

  // Clear frozen flags for players whose freeze expired
  for (const p of Object.values(room.players)) {
    if (p.frozenUntil && p.frozenUntil <= now) {
      p.frozenUntil = null;
      changed = true;
    }
  }

  return changed;
}

/** Create a new waiting room. */
export async function createRoom(roomId: string, hostId: string, hostName: string): Promise<RoomState> {
  const existing = await getRoom(roomId);
  if (existing) return existing;
  const room = newRoom(roomId, hostId, hostName);
  await saveRoom(room);
  return room;
}

/** Add (or re-add) a player to a waiting room. */
export async function addPlayer(
  roomId: string,
  playerId: string,
  name: string,
): Promise<{ room: RoomState } | { error: string }> {
  let room = await getRoom(roomId);
  if (!room) {
    room = await createRoom(roomId, playerId, name);
    return { room };
  }
  if (room.status !== 'waiting') {
    return { error: 'Room is not accepting players' };
  }
  if (Object.keys(room.players).length >= room.maxPlayers) {
    return { error: 'Room is full' };
  }

  const existing = room.players[playerId];
  const color = existing?.color || `hsl(${Math.floor(Math.random() * 360)}, 70%, 60%)`;
  room.players[playerId] = {
    id: playerId,
    name,
    x: 0,
    y: 0,
    color,
    ready: existing?.ready ?? false,
    disconnectedAt: null,
    frozenUntil: null,
    lastSabotageAt: existing?.lastSabotageAt ?? null,
    sabotageUsesLeft: existing?.sabotageUsesLeft ?? SABOTAGE_MAX_USES,
  };
  await saveRoom(room);
  return { room };
}

/** Mark a player as disconnected (start the grace-period clock). */
export async function markDisconnected(roomId: string, playerId: string): Promise<void> {
  const room = await getRoom(roomId);
  if (!room) return;
  const p = room.players[playerId];
  if (p) {
    p.disconnectedAt = Date.now();
    await saveRoom(room);
  }
}

/** Clear a player's disconnected flag (reconnected). */
export async function clearDisconnected(roomId: string, playerId: string): Promise<boolean> {
  const room = await getRoom(roomId);
  if (!room || !room.players[playerId]) return false;
  room.players[playerId].disconnectedAt = null;
  await saveRoom(room);
  return true;
}

/** List public waiting lobbies for Quick Play. */
export async function listPublicLobbies(): Promise<Record<string, string>> {
  const data = await ensureRedis().hgetall<Record<string, string>>(publicLobbiesKey);
  return data || {};
}

/** Passage key for a wall between two adjacent cells. */
export function passageKey(cx: number, cy: number, dir: 'n' | 's' | 'e' | 'w'): string {
  const dx = dir === 'e' ? 1 : dir === 'w' ? -1 : 0;
  const dy = dir === 's' ? 1 : dir === 'n' ? -1 : 0;
  const x2 = cx + dx;
  const y2 = cy + dy;
  // Canonical ordering: smaller coordinate first
  if (y2 < cy || (y2 === cy && x2 < cx)) {
    return `${x2},${y2},${cx},${cy}`;
  }
  return `${cx},${cy},${x2},${y2}`;
}

/** Check if a passage between two cells is blocked by a temp wall. */
export function isPassageBlocked(
  room: RoomState,
  cx: number,
  cy: number,
  dir: 'n' | 's' | 'e' | 'w'
): boolean {
  const key = passageKey(cx, cy, dir);
  const now = Date.now();
  return room.sabotageEffects.tempWalls.some((t) => t.key === key && t.expiresAt > now);
}

/**
 * Start the race: generate a fair maze, place treasure at center, players
 * around the outside, set status to racing.
 */
export async function startRace(roomId: string, playerId: string): Promise<{ room: RoomState } | { error: string }> {
  const room = await getRoom(roomId);
  if (!room) return { error: 'Room not found' };
  if (room.host !== playerId) return { error: 'Only the host can start' };
  if (room.status !== 'waiting') return { error: 'Race already in progress' };

  const connected = Object.values(room.players).filter((p) => !p.disconnectedAt);
  if (connected.length < room.minPlayers) {
    return { error: `Need at least ${room.minPlayers} players` };
  }

  const maze = generateFairMaze({
    width: 21,
    height: 21,
    playerCount: connected.length,
  });

  // Reset sabotage uses and frozen state for all connected players
  for (const p of connected) {
    p.sabotageUsesLeft = SABOTAGE_MAX_USES;
    p.frozenUntil = null;
  }

  // Place players at their start positions (pixel coordinates, centered in cell)
  connected.forEach((p, i) => {
    const start = maze.starts[i % maze.starts.length];
    p.x = start.x * CELL_SIZE + CELL_SIZE / 2;
    p.y = start.y * CELL_SIZE + CELL_SIZE / 2;
  });

  room.maze = maze;
  room.status = 'racing';
  room.raceStartTime = Date.now();
  room.sabotageEffects = { tempWalls: [], freezes: [] };
  room.winner = null;

  await saveRoom(room);
  return { room };
}

/**
 * Move a player in a direction. Validates walls, temp walls, bounds, and freeze.
 * Returns the updated room or an error.
 */
export async function movePlayer(
  roomId: string,
  playerId: string,
  direction: 'n' | 's' | 'e' | 'w'
): Promise<{ room: RoomState } | { error: string }> {
  const room = await getRoom(roomId);
  if (!room) return { error: 'Room not found' };
  if (room.status !== 'racing') return { error: 'Race not in progress' };

  const p = room.players[playerId];
  if (!p) return { error: 'Player not in room' };
  if (p.frozenUntil && p.frozenUntil > Date.now()) {
    return { error: 'Player is frozen' };
  }

  const maze = room.maze;
  if (!maze) return { error: 'No maze' };

  // Current cell
  const cx = Math.round(p.x / CELL_SIZE);
  const cy = Math.round(p.y / CELL_SIZE);

  // Target cell
  const dx = direction === 'e' ? 1 : direction === 'w' ? -1 : 0;
  const dy = direction === 's' ? 1 : direction === 'n' ? -1 : 0;
  const nx = cx + dx;
  const ny = cy + dy;

  // Bounds check
  if (nx < 0 || nx >= maze.width || ny < 0 || ny >= maze.height) {
    return { error: 'Out of bounds' };
  }

  // Wall check (permanent)
  const wallBit = direction === 'n' ? 1 : direction === 's' ? 2 : direction === 'e' ? 4 : 8;
  if (maze.cells[cy][cx] & wallBit) {
    return { error: 'Wall blocks path' };
  }

  // Temp wall check
  if (isPassageBlocked(room, cx, cy, direction)) {
    return { error: 'Passage blocked by temp wall' };
  }

  // Move to center of target cell
  p.x = nx * CELL_SIZE + CELL_SIZE / 2;
  p.y = ny * CELL_SIZE + CELL_SIZE / 2;

  // Check win: reached treasure?
  if (maze.treasure.x === nx && maze.treasure.y === ny) {
    room.status = 'finished';
    room.winner = playerId;
  }

  await saveRoom(room);
  return { room };
}

/**
 * Apply a sabotage effect. Validates cooldown and uses.
 * kind: 'temp_wall' | 'freeze'
 */
export async function applySabotage(
  roomId: string,
  instigatorId: string,
  kind: 'temp_wall' | 'freeze',
  target: { cx: number; cy: number; dir: 'n' | 's' | 'e' | 'w' } | { playerId: string }
): Promise<{ room: RoomState } | { error: string }> {
  const room = await getRoom(roomId);
  if (!room) return { error: 'Room not found' };
  if (room.status !== 'racing') return { error: 'Race not in progress' };

  const instigator = room.players[instigatorId];
  if (!instigator) return { error: 'Player not in room' };
  if (instigator.frozenUntil && instigator.frozenUntil > Date.now()) {
    return { error: 'You are frozen' };
  }
  if (instigator.sabotageUsesLeft <= 0) {
    return { error: 'No sabotage uses left' };
  }
  const now = Date.now();
  if (instigator.lastSabotageAt && now - instigator.lastSabotageAt < SABOTAGE_COOLDOWN_MS) {
    return { error: 'Sabotage on cooldown' };
  }

  if (kind === 'temp_wall') {
    const { cx, cy, dir } = target as { cx: number; cy: number; dir: 'n' | 's' | 'e' | 'w' };
    const maze = room.maze;
    if (!maze) return { error: 'No maze' };
    // Validate the passage exists (no permanent wall)
    const wallBit = dir === 'n' ? 1 : dir === 's' ? 2 : dir === 'e' ? 4 : 8;
    if (maze.cells[cy][cx] & wallBit) return { error: 'No passage there' };
    const nx = cx + (dir === 'e' ? 1 : dir === 'w' ? -1 : 0);
    const ny = cy + (dir === 's' ? 1 : dir === 'n' ? -1 : 0);
    if (nx < 0 || nx >= maze.width || ny < 0 || ny >= maze.height) {
      return { error: 'Out of bounds' };
    }

    const key = passageKey(cx, cy, dir);
    room.sabotageEffects.tempWalls.push({ key, expiresAt: now + TEMP_WALL_MS });

    // Anti-trapping: after placing, verify all players can still reach treasure
    // If not, revert the placement
    const playersCanReach = Object.values(room.players).every((p) => {
      const px = Math.round(p.x / CELL_SIZE);
      const py = Math.round(p.y / CELL_SIZE);
      if (px < 0 || px >= maze.width || py < 0 || py >= maze.height) return true;
      // Temporarily add the wall to the maze for the check
      const original = maze.cells[cy][cx];
      const opposite = dir === 'n' ? 's' : dir === 's' ? 'n' : dir === 'e' ? 'w' : 'e';
      const oppBit = opposite === 'n' ? 1 : opposite === 's' ? 2 : opposite === 'e' ? 4 : 8;
      maze.cells[cy][cx] |= wallBit;
      maze.cells[ny][nx] |= oppBit;
      const canReach = bfsPathLength(maze.cells, { x: px, y: py }, maze.treasure) !== null;
      maze.cells[cy][cx] = original;
      maze.cells[ny][nx] &= ~oppBit;
      return canReach;
    });

    if (!playersCanReach) {
      return { error: 'Would trap a player' };
    }
  } else {
    const { playerId: targetId } = target as { playerId: string };
    const targetPlayer = room.players[targetId];
    if (!targetPlayer) return { error: 'Target not found' };
    if (targetId === instigatorId) return { error: 'Cannot freeze yourself' };
    if (targetPlayer.frozenUntil && targetPlayer.frozenUntil > now) {
      return { error: 'Target already frozen' };
    }
    targetPlayer.frozenUntil = now + FREEZE_MS;
    room.sabotageEffects.freezes.push({ playerId: targetId, expiresAt: now + FREEZE_MS });
  }

  instigator.lastSabotageAt = now;
  instigator.sabotageUsesLeft -= 1;

  await saveRoom(room);
  return { room };
}

/** BFS path length helper used internally for anti-trapping. */
function bfsPathLength(
  cells: number[][],
  start: { x: number; y: number },
  goal: { x: number; y: number }
): number | null {
  const h = cells.length;
  const w = cells[0].length;
  const visited = Array(h).fill(null).map(() => Array(w).fill(false));
  const queue: { x: number; y: number; dist: number }[] = [
    { x: start.x, y: start.y, dist: 0 },
  ];
  visited[start.y][start.x] = true;

  while (queue.length > 0) {
    const { x, y, dist } = queue.shift()!;
    if (x === goal.x && y === goal.y) return dist;

    const dirs: { dx: number; dy: number; bit: number }[] = [
      { dx: 0, dy: -1, bit: 1 },
      { dx: 0, dy: 1, bit: 2 },
      { dx: 1, dy: 0, bit: 4 },
      { dx: -1, dy: 0, bit: 8 },
    ];
    for (const { dx, dy, bit } of dirs) {
      if (cells[y][x] & bit) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && !visited[ny][nx]) {
        visited[ny][nx] = true;
        queue.push({ x: nx, y: ny, dist: dist + 1 });
      }
    }
  }
  return null;
}
