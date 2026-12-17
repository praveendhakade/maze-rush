import { Redis } from "@upstash/redis";

/**
 * Resolve Upstash Redis credentials from multiple possible env var names.
 * Vercel KV sets KV_REST_API_URL / KV_REST_API_TOKEN.
 * Upstash sets UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.
 */
function resolveRedisConfig(): { url: string; token: string } | null {
  const candidates: Array<{ url: string | undefined; token: string | undefined }> = [
    { url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN },
    { url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN },
    { url: process.env.REDIS_URL, token: process.env.REDIS_TOKEN },
  ];

  for (const c of candidates) {
    if (c.url && c.token) {
      console.log("[Redis] Using config from env:", c.url.substring(0, 30) + "...");
      return { url: c.url, token: c.token };
    }
  }

  console.error(
    "[Redis] No Redis credentials found. Checked KV_REST_API_URL/TOKEN, UPSTASH_REDIS_REST_URL/TOKEN, REDIS_URL/TOKEN."
  );
  return null;
}

let _redis: Redis | null = null;
let _redisError: string | null = null;

export function getRedis(): Redis | null {
  if (_redis) return _redis;
  if (_redisError) return null;

  const config = resolveRedisConfig();
  if (!config) {
    _redisError = "No Redis credentials found in env vars";
    return null;
  }

  try {
    _redis = new Redis({ url: config.url, token: config.token });
    return _redis;
  } catch (e) {
    _redisError = e instanceof Error ? e.message : String(e);
    console.error("[Redis] Failed to create client:", _redisError);
    return null;
  }
}

export function redisError(): string | null {
  return _redisError;
}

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
  const r = getRedis();
  if (!r) {
    return {
      ok: false,
      error: redisError() || "Redis client not initialized",
    };
  }
  const start = Date.now();
  try {
    await r.ping();
    return { ok: true, ping: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
