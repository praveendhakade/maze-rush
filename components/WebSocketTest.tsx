'use client';

import { useEffect, useState, useRef } from 'react';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3000/api/ws';

export default function WebSocketTest() {
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [messages, setMessages] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [redisHealth, setRedisHealth] = useState<{ ok: boolean; ping?: number; error?: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(`${WS_URL}?room=test-room&player=guest-${Math.random().toString(36).slice(2)}`);
    wsRef.current = ws;

    ws.onopen = () => setStatus('connected');
    ws.onclose = () => setStatus('disconnected');
    ws.onerror = () => setStatus('disconnected');

    ws.onmessage = (event) => {
      setMessages((prev) => [`${event.data}`, ...prev.slice(0, 49)]);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, []);

  const checkHealth = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3000'}/api/ws?health=1`);
      const data = await res.json();
      setRedisHealth(data);
    } catch (e) {
      setRedisHealth({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  useEffect(() => {
    checkHealth();
    const id = setInterval(checkHealth, 10000);
    return () => clearInterval(id);
  }, []);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !wsRef.current) return;
    wsRef.current.send(input);
    setMessages((prev) => [`[me] ${input}`, ...prev]);
    setInput('');
  };

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-900/80 p-6 shadow-lg backdrop-blur-sm">
      <div className="flex items-center gap-2 mb-4">
        <span className={`w-2 h-2 rounded-full ${status === 'connected' ? 'bg-green-400 animate-pulse' : 'bg-gray-600'}`}></span>
        <span className="font-mono text-sm">{status === 'connected' ? 'WebSocket connected' : 'WebSocket disconnected'}</span>
      </div>

      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-400 mb-2">Redis health</h2>
        <div className="text-xs font-mono">
          {redisHealth ? (
            redisHealth.ok
              ? `✓ OK (${redisHealth.ping}ms)`
              : `✗ ${redisHealth.error}`
          ) : 'checking…'}
        </div>
      </div>

      <div className="h-48 overflow-y-auto border border-gray-700 rounded p-3 mb-4 text-sm font-mono text-gray-300 bg-black/40">
        {messages.map((m, i) => (
          <div key={i} className="mb-1 break-all">{m}</div>
        ))}
      </div>

      <form onSubmit={send} className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type a message to echo (broadcasts via Redis)"
          className="flex-1 px-3 py-2 rounded bg-gray-800 border border-gray-600 text-white placeholder-gray-500 focus:border-green-500 outline-none"
          disabled={status !== 'connected'}
        />
        <button
          type="submit"
          disabled={status !== 'connected' || !input.trim()}
          className="px-4 py-2 rounded bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white font-semibold"
        >
          Send
        </button>
      </form>

      <p className="text-xs text-gray-500 mt-2">
        Open this page in two tabs/browsers — messages publish to Redis and are forwarded to all connected clients.
      </p>
    </div>
  );
}
