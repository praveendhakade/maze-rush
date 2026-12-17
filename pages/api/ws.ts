/**
 * WebSocket endpoint for Maze Rush rooms.
 *
 * Cross-instance broadcast pattern:
 *   - Each function instance holds live WebSocket connections in memory (per-instance map).
 *   - Authoritative room state lives in Upstash Redis (`room:{roomId}`).
 *   - State changes are published to Redis (`room:{roomId}:broadcast`); every instance
 *     subscribed to a room's channel forwards Redis messages to its local clients.
 *
 * Message protocol (client -> server, JSON):
 *   { type: 'join', roomId, playerId, name }            join or create a room
 *   { type: 'reconnect', roomId, playerId, name }        rejoin after disconnect (within grace)
 *   { type: 'ready', ready: boolean }                    toggle ready
 *   { type: 'start_game' }                               host starts countdown
 *   { type: 'move', direction: 'n'|'s'|'e'|'w' }         move player
 *   { type: 'sabotage', kind: 'temp_wall'|'freeze', target: {...} }
 *
 * Server -> client (JSON):
 *   { type: 'connected', room, player }
 *   { type: 'joined', room }
 *   { type: 'reconnected', room }
 *   { type: 'state', room }                              full room snapshot
 *   { type: 'error', error }
 */

import type { ServerResponse, IncomingMessage } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  getRedis,
  broadcastChannel,
  healthCheck,
} from '@/lib/redis';

function ensureRedis() {
  const r = getRedis();
  if (!r) throw new Error("Redis not initialized — missing credentials");
  return r;
}
import {
  getRoom,
  saveRoom,
  addPlayer,
  createRoom,
  markDisconnected,
  clearDisconnected,
  cleanupStaleDisconnections,
  newRoom,
  expireEffects,
  startRace,
  movePlayer,
  applySabotage,
  passageKey,
  CELL_SIZE,
  RECONNECT_GRACE_MS,
} from '@/lib/rooms';

export const config = {
  api: {
    bodyParser: false,
  },
};

// ---------------------------------------------------------------------------
// Per-instance connection registry
// ---------------------------------------------------------------------------

const connectionsByRoom = new Map<string, Set<WebSocket>>();
const wsRoomId = new WeakMap<WebSocket, string>();
const wsPlayerId = new WeakMap<WebSocket, string>();
const subscribedChannels = new Set<string>();
const disconnectTimers = new Map<string, NodeJS.Timeout>(); // key: "roomId:playerId"

function getRoomSet(roomId: string): Set<WebSocket> {
  let set = connectionsByRoom.get(roomId);
  if (!set) {
    set = new Set();
    connectionsByRoom.set(roomId, set);
  }
  return set;
}

function broadcastToRoom(roomId: string, message: string) {
  const set = getRoomSet(roomId);
  set.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  });
}

/** Publish the current room snapshot to Redis so all instances receive it. */
async function publishState(roomId: string) {
  const room = await getRoom(roomId);
  if (!room) return;
  await ensureRedis().publish(
    broadcastChannel(roomId),
    JSON.stringify({ type: 'state', room })
  );
}

/** Subscribe to a room's Redis broadcast channel (idempotent per instance). */
async function ensureSubscriber(roomId: string) {
  if (subscribedChannels.has(roomId)) return;
  subscribedChannels.add(roomId);
  const channel = broadcastChannel(roomId);

  try {
    const subscriber = await ensureRedis().subscribe(channel);
    subscriber.on('message', (event: { channel: string; message: unknown }) => {
      const payload =
        typeof event.message === 'string'
          ? event.message
          : JSON.stringify(event.message);
      getRoomSet(roomId).forEach((ws) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      });
    });
    subscriber.on('error', (err: Error) => {
      console.error(`Redis subscriber error for ${channel}:`, err);
    });
  } catch (e) {
    console.error(`Redis subscriber setup failed for ${channel}:`, e);
  }
}

/** Schedule a 20s grace-period cleanup for a disconnected player. */
function scheduleCleanup(roomId: string, playerId: string) {
  const key = `${roomId}:${playerId}`;
  if (disconnectTimers.has(key)) return;
  const timer = setTimeout(async () => {
    disconnectTimers.delete(key);
    const room = await getRoom(roomId);
    if (!room) return;
    const p = room.players[playerId];
    if (p && p.disconnectedAt && Date.now() - p.disconnectedAt > RECONNECT_GRACE_MS) {
      delete room.players[playerId];
      await saveRoom(room);
      await publishState(roomId);
    }
  }, RECONNECT_GRACE_MS);
  disconnectTimers.set(key, timer);
}

function clearCleanup(roomId: string, playerId: string) {
  const key = `${roomId}:${playerId}`;
  const t = disconnectTimers.get(key);
  if (t) {
    clearTimeout(t);
    disconnectTimers.delete(key);
  }
}

/** Handle a join or reconnect message. */
async function handleJoin(
  ws: WebSocket,
  roomId: string,
  playerId: string,
  name: string
) {
  console.log(`[WS] handleJoin: room=${roomId} player=${playerId} name=${name}`);
  let room = await getRoom(roomId);
  const isReconnect = Boolean(room && room.players[playerId]);

  if (!room) {
    room = await createRoom(roomId, playerId, name);
  } else if (isReconnect) {
    await clearDisconnected(roomId, playerId);
    clearCleanup(roomId, playerId);
  } else {
    const result = await addPlayer(roomId, playerId, name);
    if ('error' in result) {
      ws.send(JSON.stringify({ type: 'error', error: result.error }));
      return;
    }
    room = result.room;
  }

  wsRoomId.set(ws, roomId);
  wsPlayerId.set(ws, playerId);
  await ensureSubscriber(roomId);
  getRoomSet(roomId).add(ws);

  ws.send(
    JSON.stringify({
      type: isReconnect ? 'reconnected' : 'joined',
      room,
    })
  );

  await publishState(roomId);
}

/** Check if a countdown should transition to racing (lazy evaluation). */
async function maybeTransitionCountdown(roomId: string) {
  const room = await getRoom(roomId);
  if (!room || room.status !== 'countdown') return;
  if (!room.countdownStart) return;
  if (Date.now() - room.countdownStart < 3000) return; // 3s countdown

  const result = await startRace(roomId, room.host);
  if ('error' in result) {
    // Fall back to waiting if start failed
    room.status = 'waiting';
    room.countdownStart = null;
    await saveRoom(room);
    await publishState(roomId);
    return;
  }
  await publishState(roomId);
}

/** Handle incoming WebSocket messages. */
async function handleMessage(ws: WebSocket, parsed: any) {
  switch (parsed.type) {
    case 'join':
      await handleJoin(ws, parsed.roomId, parsed.playerId, parsed.name || 'Guest');
      break;

    case 'reconnect':
      await handleJoin(ws, parsed.roomId, parsed.playerId, parsed.name || 'Guest');
      break;

    case 'ready': {
      const roomId = wsRoomId.get(ws);
      const playerId = wsPlayerId.get(ws);
      if (!roomId || !playerId) return;
      const room = await getRoom(roomId);
      if (!room || !room.players[playerId]) return;
      room.players[playerId].ready = parsed.ready !== false;
      await saveRoom(room);
      await publishState(roomId);
      break;
    }

    case 'start_game': {
      const roomId = wsRoomId.get(ws);
      const playerId = wsPlayerId.get(ws);
      if (!roomId || !playerId) return;
      const room = await getRoom(roomId);
      if (!room) return;
      if (room.host !== playerId) {
        ws.send(JSON.stringify({ type: 'error', error: 'Only the host can start' }));
        return;
      }
      if (room.status !== 'waiting') return;
      const connected = Object.values(room.players).filter(
        (p) => !p.disconnectedAt
      ).length;
      if (connected < room.minPlayers) {
        ws.send(
          JSON.stringify({
            type: 'error',
            error: `Need at least ${room.minPlayers} players to start`,
          })
        );
        return;
      }
      room.status = 'countdown';
      room.countdownStart = Date.now();
      await saveRoom(room);
      await publishState(roomId);
      break;
    }

    case 'move': {
      const roomId = wsRoomId.get(ws);
      const playerId = wsPlayerId.get(ws);
      if (!roomId || !playerId) return;
      // Lazy countdown transition
      await maybeTransitionCountdown(roomId);
      const result = await movePlayer(roomId, playerId, parsed.direction);
      if ('error' in result) {
        ws.send(JSON.stringify({ type: 'error', error: result.error }));
        return;
      }
      // Expire any effects that timed out during this move
      const room = result.room;
      if (expireEffects(room)) await saveRoom(room);
      await publishState(roomId);
      break;
    }

    case 'sabotage': {
      const roomId = wsRoomId.get(ws);
      const playerId = wsPlayerId.get(ws);
      if (!roomId || !playerId) return;
      await maybeTransitionCountdown(roomId);
      const result = await applySabotage(roomId, playerId, parsed.kind, parsed.target);
      if ('error' in result) {
        ws.send(JSON.stringify({ type: 'error', error: result.error }));
        return;
      }
      if (expireEffects(result.room)) await saveRoom(result.room);
      await publishState(roomId);
      break;
    }

    default:
      ws.send(JSON.stringify({ type: 'error', error: `Unknown message type: ${parsed.type}` }));
  }
}

// ---------------------------------------------------------------------------
// HTTP handler (WebSocket upgrade + REST health)
// ---------------------------------------------------------------------------

export default async function handler(
  req: IncomingMessage & { socket: any },
  res: ServerResponse
) {
  if ((req.headers.upgrade || '').toLowerCase() === 'websocket') {
    const wss = new WebSocketServer({ noServer: true });

    wss.handleUpgrade(req, req.socket, Buffer.alloc(0), (ws: WebSocket) => {
      const url = new URL(req.url || 'http://localhost', 'http://localhost');
      const roomId = url.searchParams.get('room') || 'default';
      const playerId = url.searchParams.get('player') || 'anon';

      console.log(`[WS] New connection: room=${roomId} player=${playerId}`);

      ws.send(
        JSON.stringify({ type: 'connected', room: roomId, player: playerId })
      );

      ws.on('message', async (raw: Buffer) => {
        try {
          const parsed = JSON.parse(raw.toString());
          console.log(`[WS] Message from ${playerId}: ${parsed.type}`);
          await handleMessage(ws, parsed);
        } catch {
          ws.send(JSON.stringify({ type: 'error', error: 'Invalid message format' }));
        }
      });

      ws.on('close', () => {
        console.log(`[WS] Connection closed: room=${roomId} player=${playerId}`);
        const rid = wsRoomId.get(ws);
        const pid = wsPlayerId.get(ws);
        if (rid && pid) {
          markDisconnected(rid, pid).then(() => {
            scheduleCleanup(rid, pid);
            publishState(rid);
          });
        }
        if (rid) getRoomSet(rid).delete(ws);
        wsRoomId.delete(ws);
        wsPlayerId.delete(ws);
      });

      ws.on('error', (err: Error) => {
        console.error(`[WS] Error room=${roomId} player=${playerId}:`, err);
        const rid = wsRoomId.get(ws);
        const pid = wsPlayerId.get(ws);
        if (rid && pid) {
          markDisconnected(rid, pid);
        }
        if (rid) getRoomSet(rid).delete(ws);
        wsRoomId.delete(ws);
        wsPlayerId.delete(ws);
      });
    });

    return;
  }

  const url = new URL(req.url || 'http://localhost', 'http://localhost');
  if (url.searchParams.get('health') === '1') {
    const health = await healthCheck();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(health));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}
