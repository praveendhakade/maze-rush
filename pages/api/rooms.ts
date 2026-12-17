/**
 * REST endpoints for room management:
 *   GET  /api/rooms?list=1   -> list public waiting lobbies
 *   POST /api/rooms          -> create a room (body: { name }) -> { roomId, hostId }
 */

import type { ServerResponse, IncomingMessage } from 'http';
import { createRoom, listPublicLobbies } from '@/lib/rooms';

export default async function handler(
  req: IncomingMessage & { socket: any },
  res: ServerResponse
) {
  const url = new URL(req.url || 'http://localhost', 'http://localhost');

  if (req.method === 'GET' && url.searchParams.get('list') === '1') {
    try {
      const lobbies = await listPublicLobbies();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(lobbies));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to list lobbies' }));
    }
    return;
  }

  if (req.method === 'POST') {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
    }
    let payload: { name?: string };
    try {
      payload = JSON.parse(body || '{}');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON body' }));
      return;
    }

    const name = (payload.name || 'Guest').slice(0, 32);
    const hostId = `player-${Math.random().toString(36).slice(2, 10)}`;
    const roomId = Math.random().toString(36).slice(2, 8).toUpperCase();

    try {
      const room = await createRoom(roomId, hostId, name);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ roomId: room.roomId, hostId, room }));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to create room' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}
