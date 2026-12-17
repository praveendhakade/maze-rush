'use client';

import { useEffect, useState } from 'react';
import type { RoomState, UseRoomSocketReturn } from './useRoomSocket';

interface RoomLobbyProps {
  roomId: string;
  playerId: string;
  name: string;
  isHost: boolean;
  room: RoomState | null;
  send: (data: unknown) => void;
  reconnect: () => void;
  wsStatus: 'connecting' | 'connected' | 'disconnected';
}

export default function RoomLobby({
  roomId,
  playerId,
  name,
  isHost,
  room,
  send,
  reconnect,
  wsStatus,
}: RoomLobbyProps) {
  const [localReady, setLocalReady] = useState(false);

  // Sync local ready state with room
  useEffect(() => {
    if (room?.players[playerId]) {
      setLocalReady(room.players[playerId].ready);
    }
  }, [room, playerId]);

  // If race has started, this component should not render (GameBoard takes over)
  if (!room) {
    if (wsStatus === 'disconnected') {
      return (
        <div className="flex flex-col items-center justify-center h-full text-center">
          <h2 className="text-2xl font-bold text-white mb-4">Disconnected</h2>
          <p className="text-gray-400 mb-6">
            Could not connect to the room. Please try refreshing.
          </p>
          <button
            onClick={reconnect}
            className="px-6 py-2 rounded bg-green-600 hover:bg-green-500 text-white font-semibold"
          >
            Reconnect
          </button>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-500"></div>
        <p className="mt-4 text-gray-400">Joining room…</p>
      </div>
    );
  }
  if (room.status === 'racing') return null;

  const connectedPlayers = Object.values(room.players).filter(
    (p) => !p.disconnectedAt
  );
  const disconnectedPlayers = Object.values(room.players).filter(
    (p) => !!p.disconnectedAt
  );

  const canStart =
    isHost &&
    room.status === 'waiting' &&
    connectedPlayers.length >= 2;

  const countdownSeconds = room.countdownStart
    ? Math.max(0, 3 - Math.floor((Date.now() - room.countdownStart) / 1000))
    : 0;

  const handleReady = () => {
    send({ type: 'ready', ready: !localReady });
  };

  const handleStart = () => {
    send({ type: 'start_game' });
  };

  if (wsStatus === 'disconnected') {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center">
        <h2 className="text-2xl font-bold text-white mb-4">Disconnected</h2>
        <p className="text-gray-400 mb-6">
          Lost connection to the room. Reconnecting will preserve your slot for 20 seconds.
        </p>
        <button
          onClick={reconnect}
          className="px-6 py-2 rounded bg-green-600 hover:bg-green-500 text-white font-semibold"
        >
          Reconnect
        </button>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="flex flex-col items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-500"></div>
        <p className="mt-4 text-gray-400">Joining room…</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl w-full space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">Maze Rush</h1>
          <p className="text-gray-400">Room <span className="font-mono text-yellow-400">{room.roomId}</span></p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold ${
              room.status === 'waiting'
                ? 'bg-blue-900/50 text-blue-400 border border-blue-500/30'
                : 'bg-yellow-900/50 text-yellow-400 border border-yellow-500/30'
            }`}
          >
            {room.status === 'countdown' ? `Starting in ${countdownSeconds}…` : room.status.toUpperCase()}
          </span>
          {wsStatus === 'connected' ? (
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-green-400"></span>
              <span className="text-xs text-gray-400">Live</span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-gray-600"></span>
              <span className="text-xs text-gray-500">Connecting…</span>
            </span>
          )}
        </div>
      </div>

      {room.status === 'countdown' && countdownSeconds > 0 && (
        <div className="rounded-lg border border-yellow-500/30 bg-yellow-900/20 p-4 text-center">
          <h2 className="text-xl font-bold text-yellow-300">Race starting in {countdownSeconds}</h2>
          <p className="text-sm text-gray-400 mt-1">Get ready…</p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {connectedPlayers.map((p) => (
          <div
            key={p.id}
            className={`flex items-center gap-3 p-3 rounded-lg border ${
              p.id === playerId
                ? 'bg-blue-900/20 border-blue-500/30'
                : 'bg-gray-800/50 border-gray-700'
            }`}
          >
            <div className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
            <span className={`text-sm font-medium ${p.id === playerId ? 'text-white' : 'text-gray-300'}`}>
              {p.name}
            </span>
            {p.id === room.host && (
              <span className="ml-auto text-[10px] uppercase tracking-wider text-gray-500 font-medium">
                host
              </span>
            )}
            {p.ready ? (
              <span className="ml-auto text-[10px] uppercase tracking-wider text-green-400 font-medium">
                ready
              </span>
            ) : null}
          </div>
        ))}
        {disconnectedPlayers.length > 0 && (
          <div className="col-span-full bg-red-900/20 border border-red-500/30 rounded-lg p-3">
            <h3 className="text-xs font-bold text-red-400 uppercase tracking-wider mb-1">
              Disconnected (rejoin within 20s)
            </h3>
            <div className="text-sm text-gray-300 space-y-1">
              {disconnectedPlayers.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: p.color }} />
                  <span className="text-sm">{p.name}</span>
                  <span className="ml-auto text-[10px] text-gray-500">
                    {Math.ceil((Date.now() - (p.disconnectedAt || 0)) / 1000)}s ago
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="bg-gray-900/50 rounded-xl p-4 border border-gray-700">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">You</p>
            <button
              onClick={handleReady}
              className={`flex items-center gap-2 px-4 py-2 rounded bg-gray-800 hover:bg-gray-700 border ${
                localReady ? 'border-green-500' : 'border-gray-600'
              } text-white`}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: room.players[playerId]?.color }} />
              {localReady ? 'Ready' : 'Not Ready'}
            </button>
          </div>
          {isHost && room.status === 'waiting' && (
            <button
              onClick={handleStart}
              disabled={!canStart}
              className={`px-6 py-2 rounded text-white font-semibold ${
                !canStart
                  ? 'bg-gray-600 text-gray-400 cursor-not-allowed'
                  : 'bg-green-600 hover:bg-green-500'
              }`}
            >
              {connectedPlayers.length < 2
                ? `Wait for players (${connectedPlayers.length}/2)`
                : 'Start Race'}
            </button>
          )}
        </div>
        {!isHost && room.status === 'waiting' && (
          <p className="mt-3 text-xs text-gray-500">
            Waiting for the host to start the race…
          </p>
        )}
      </div>

      <div className="text-[10px] text-gray-600 text-center">
        {connectedPlayers.length}/{room.maxPlayers} players ·
        {Object.keys(room.players).length} total slots
      </div>
    </div>
  );
}
