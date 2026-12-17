'use client';

import { useEffect, useState, useCallback, useRef } from 'react';

export type RoomStatus = 'waiting' | 'countdown' | 'racing' | 'finished';

export interface RoomPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  color: string;
  ready: boolean;
  disconnectedAt: number | null;
  frozenUntil: number | null;
  lastSabotageAt: number | null;
  sabotageUsesLeft: number;
}

export interface SabotageEffects {
  tempWalls: Array<{ key: string; expiresAt: number }>;
  freezes: Array<{ playerId: string; expiresAt: number }>;
}

export interface RoomState {
  roomId: string;
  status: RoomStatus;
  host: string;
  players: Record<string, RoomPlayer>;
  maxPlayers: number;
  minPlayers: number;
  createdAt: number;
  updatedAt: number;
  countdownStart: number | null;
  raceStartTime: number | null;
  maze: any;
  treasure: { x: number; y: number } | null;
  winner: string | null;
  sabotageEffects: SabotageEffects;
}

export interface UseRoomSocketReturn {
  room: RoomState | null;
  status: 'connecting' | 'connected' | 'disconnected';
  send: (data: unknown) => void;
  reconnect: () => void;
}

export function useRoomSocket(
  roomId: string,
  playerId: string,
  name: string
): UseRoomSocketReturn {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>(
    'connecting'
  );
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);

  const baseUrl = useCallback(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000';
    const { protocol, host } = window.location;
    const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${host}`;
  }, []);

  const wsUrl = useCallback(() => {
    return `${baseUrl()}/api/ws?room=${encodeURIComponent(roomId)}&player=${encodeURIComponent(playerId)}`;
  }, [roomId, playerId, baseUrl]);

  const connect = useCallback(() => {
    setStatus('connecting');
    const ws = new WebSocket(wsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus('connected');
      // Identify ourselves as a (re)join
      ws.send(
        JSON.stringify({ type: 'join', roomId, playerId, name })
      );
    };

    ws.onclose = (event) => {
      console.log('WebSocket closed:', event.code, event.reason);
      setStatus('disconnected');
      wsRef.current = null;
    };

    ws.onerror = (event) => {
      console.error('WebSocket error:', event);
      setStatus('disconnected');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        switch (msg.type) {
          case 'connected':
            // Handled by onopen; we already sent join
            break;
          case 'joined':
          case 'reconnected':
          case 'state':
            setRoom(msg.room ?? null);
            break;
          case 'error':
            console.error('Room error:', msg.error);
            break;
          default:
            break;
        }
      } catch {
        // Ignore unparseable messages
      }
    };

    reconnectRef.current = connect;

    return () => {
      ws.close();
      wsRef.current = null;
      reconnectRef.current = null;
    };
  }, [roomId, playerId, name, wsUrl]);

  useEffect(() => {
    return connect();
  }, [connect]);

  const send = useCallback((data: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(data));
    }
  }, []);

  const reconnect = useCallback(() => {
    reconnectRef.current?.();
  }, []);

  return { room, status, send, reconnect };
}
