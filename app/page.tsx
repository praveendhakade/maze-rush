'use client';

import { useEffect, useState } from 'react';


function generateRoomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function generatePlayerId() {
  return `player-${Math.random().toString(36).slice(2, 10)}`;
}

export default function Home() {
  const [name, setName] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('maze-rush-name') || 'Guest';
    }
    return 'Guest';
  });
  const [roomCode, setRoomCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lobbies, setLobbies] = useState<Record<string, any>>({});
  const [lobbiesLoading, setLobbiesLoading] = useState(false);

  // Persist name
  useEffect(() => {
    localStorage.setItem('maze-rush-name', name);
  }, [name]);

  // Fetch public lobbies for Quick Play
  useEffect(() => {
    let cancelled = false;
    async function fetchLobbies() {
      setLobbiesLoading(true);
      try {
        const res = await fetch('/api/rooms?list=1');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setLobbies(data);
        }
      } catch {
        // Ignore fetch errors in dev
      } finally {
        if (!cancelled) setLobbiesLoading(false);
      }
    }
    fetchLobbies();
    return () => { cancelled = true; };
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error('Failed to create room');
      const data = await res.json();
      localStorage.setItem('maze-rush-playerId', data.hostId);
      window.location.href = `/lobby/${data.roomId}`;
    } catch {
      setError('Failed to create room. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const code = roomCode.trim().toUpperCase();
    if (!code) {
      setError('Enter a room code');
      return;
    }
    localStorage.setItem('maze-rush-playerId', generatePlayerId());
    window.location.href = `/lobby/${code}`;
  };

  const handleQuickPlay = async () => {
    setError('');
    setLoading(true);
    try {
      // Find a lobby with space (< 8 players, waiting status)
      const entries = Object.entries(lobbies);
      const openLobby = entries.find(
        ([, info]: [string, any]) =>
          info.status === 'waiting' && info.playerCount < info.maxPlayers
      );

      if (openLobby) {
        localStorage.setItem('maze-rush-playerId', generatePlayerId());
        window.location.href = `/lobby/${openLobby[0]}`;
      } else {
        // No open lobby; create one
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        });
        if (!res.ok) throw new Error('Failed to create lobby');
        const data = await res.json();
        localStorage.setItem('maze-rush-playerId', data.hostId);
        window.location.href = `/lobby/${data.roomId}`;
      }
    } catch {
      setError('Quick Play unavailable. Create a room instead.');
    } finally {
      setLoading(false);
    }
  };

  const [playerId, setPlayerId] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('maze-rush-playerId') || generatePlayerId();
    }
    return generatePlayerId();
  });

  // Persist the generated playerId on first client render
  useEffect(() => {
    if (typeof window !== 'undefined' && !localStorage.getItem('maze-rush-playerId')) {
      localStorage.setItem('maze-rush-playerId', playerId);
    }
  }, [playerId]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#0b0c10]">
      <div className="max-w-md w-full space-y-6">
        <div className="text-center">
          <h1 className="text-4xl font-bold text-white tracking-tight">Maze Rush</h1>
          <p className="mt-2 text-gray-400">Real-time multiplayer maze race</p>
        </div>

        <div className="rounded-xl border border-gray-700 bg-gray-900/80 p-6 shadow-lg backdrop-blur-sm space-y-5">
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Your name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded bg-gray-800 border border-gray-600 text-white placeholder-gray-500 focus:border-green-500 outline-none"
              placeholder="Guest"
              maxLength={32}
            />
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-semibold text-gray-400 uppercase tracking-wider">
              Room code (optional)
            </label>
            <div className="flex gap-2">
              <input
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                className="flex-1 px-3 py-2 rounded bg-gray-800 border border-gray-600 text-white placeholder-gray-500 focus:border-green-500 outline-none uppercase"
                placeholder="ABC123"
                maxLength={8}
              />
              <button
                onClick={handleJoin}
                disabled={loading || !roomCode.trim()}
                className="px-4 py-2 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white font-semibold"
              >
                Join
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded bg-red-900/30 border border-red-500/30 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <button
              onClick={handleCreate}
              disabled={loading}
              className="w-full px-4 py-3 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold text-lg"
            >
              {loading ? 'Creating…' : 'Create Room'}
            </button>
            <button
              onClick={handleQuickPlay}
              disabled={loading || lobbiesLoading}
              className="w-full px-4 py-3 rounded bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold text-lg"
            >
              {loading ? 'Finding lobby…' : lobbiesLoading ? 'Searching…' : 'Quick Play'}
            </button>
          </div>

          <div className="border-t border-gray-700 pt-4">
            <button
              onClick={() => setRoomCode(generateRoomCode())}
              className="text-xs text-gray-500 hover:text-gray-300 underline"
            >
              Generate a room code
            </button>
          </div>
        </div>

        <div className="text-[10px] text-gray-600 text-center">
          Next.js 16 + React + TypeScript + Tailwind · Vercel · Upstash Redis
        </div>
      </div>
    </div>
  );
}
