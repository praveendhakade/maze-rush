'use client';

import { use, useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useRoomSocket, type RoomState } from '@/components/useRoomSocket';
import RoomLobby from '@/components/RoomLobby';
import GameBoard from '@/components/GameBoard';

function generatePlayerId() {
  return `player-${Math.random().toString(36).slice(2, 10)}`;
}

export default function LobbyPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const router = useRouter();
  const { roomId: rawRoomId } = use(params);
  const roomId = String(rawRoomId).toUpperCase();

  // Initialize synchronously from localStorage so hooks are always called in order
  const [playerId, setPlayerId] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('maze-rush-playerId') || generatePlayerId();
    }
    return null;
  });
  const [name, setName] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('maze-rush-name') || 'Guest';
    }
    return 'Guest';
  });

  // Persist generated values on first client render
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (!localStorage.getItem('maze-rush-playerId') && playerId) {
        localStorage.setItem('maze-rush-playerId', playerId);
      }
      if (!localStorage.getItem('maze-rush-name')) {
        localStorage.setItem('maze-rush-name', name);
      }
    }
  }, [playerId, name]);

  // Always call useRoomSocket unconditionally (Rules of Hooks)
  const { room, send, reconnect, status: wsStatus } = useRoomSocket(
    roomId,
    playerId || '',
    name
  );

  const isHost = room ? room.host === playerId : false;

  if (!playerId) return null;

  const handleBack = useCallback(() => {
    router.push('/');
  }, [router]);

  const roomStatus = room?.status || 'waiting';

  return (
    <div className="min-h-screen bg-[#0b0c10] p-4 md:p-8">
      <header className="flex items-center justify-between mb-6">
        <button
          onClick={handleBack}
          className="flex items-center gap-2 px-3 py-2 rounded bg-gray-800 hover:bg-gray-700 border border-gray-600 text-white text-sm font-medium"
        >
          ← Back
        </button>
        <div className="hidden md:flex items-center gap-2 text-xs text-gray-500">
          <span className="w-1.5 h-1.5 rounded-full bg-green-400"></span>
          <span>Room {roomId}</span>
        </div>
      </header>

      {roomStatus === 'racing' ? (
        <GameBoard
          roomId={roomId}
          playerId={playerId!}
          name={name}
          isHost={isHost}
          room={room!}
          send={send}
          reconnect={reconnect}
          wsStatus={wsStatus}
        />
      ) : (
        <RoomLobby
          roomId={roomId}
          playerId={playerId!}
          name={name}
          isHost={isHost}
          room={room!}
          send={send}
          reconnect={reconnect}
          wsStatus={wsStatus}
        />
      )}
    </div>
  );
}
