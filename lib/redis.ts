import { Redis } from "@upstash/redis";

export const redis = new Redis({
  url: process.env.KV_REST_API_URL!,
  token: process.env.KV_REST_API_TOKEN!,
});

/**
 * Room state key pattern: room:{roomId}
 * Holds the authoritative room JSON (players, status, maze, effects, etc.).
 */
export const roomKey = (roomId: string) => `room:${roomId}`;

/**
 * Cross-instance broadcast channel pattern: room:{roomId}:broadcast
 * Every function instance subscribes to this for its active rooms.
 */
export const broadcastChannel = (roomId: string) => `room:${roomId}:broadcast`;

/**
 * Public waiting lobby index for Quick Play discovery.
 * Maps roomId -> { playerCount, maxPlayers, status }
 */
export const publicLobbiesKey = "public:lobbies";

export async function healthCheck(): Promise<{
  ok: boolean;
  ping?: number;
  error?: string;
}> {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    return {
      ok: false,
      error: "Missing KV_REST_API_URL or KV_REST_API_TOKEN env vars",
    };
  }
  const start = Date.now();
  try {
    await redis.ping();
    return { ok: true, ping: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
