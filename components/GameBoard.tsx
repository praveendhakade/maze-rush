'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import type { RoomState } from './useRoomSocket';
import { CELL_SIZE } from '@/lib/rooms';

const MOVE_THROTTLE_MS = 100;

interface GameBoardProps {
  roomId: string;
  playerId: string;
  name: string;
  isHost: boolean;
  room: RoomState | null;
  send: (data: unknown) => void;
  reconnect: () => void;
  wsStatus: 'connecting' | 'connected' | 'disconnected';
}

export default function GameBoard({
  roomId,
  playerId,
  name,
  isHost,
  room,
  send,
  reconnect,
  wsStatus,
}: GameBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastMoveRef = useRef<number>(0);
  const [showWinner, setShowWinner] = useState<string | null>(null);

  const maze = room?.maze || null;
  const players = room?.players || {};
  const sabotageEffects = room?.sabotageEffects || { tempWalls: [], freezes: [] };
  const treasure = maze?.treasure;
  const winner = room?.winner;
  const roomStatus = room?.status;

  useEffect(() => {
    if (winner && winner !== showWinner) {
      setShowWinner(winner);
    }
  }, [winner, showWinner]);

  // Draw the entire game state
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !maze) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = maze.width * CELL_SIZE;
    const height = maze.height * CELL_SIZE;
    canvas.width = width;
    canvas.height = height;

    // Background
    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, width, height);

    // Draw temp walls first
    const now = Date.now();
    ctx.strokeStyle = '#ff4444';
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 10]);
    ctx.lineCap = 'round';
    for (const tw of sabotageEffects.tempWalls) {
      if (tw.expiresAt <= now) continue;
      const [x1, y1, x2, y2] = tw.key.split(',').map(Number);
      const px1 = x1 * CELL_SIZE + CELL_SIZE / 2;
      const py1 = y1 * CELL_SIZE + CELL_SIZE / 2;
      const px2 = x2 * CELL_SIZE + CELL_SIZE / 2;
      const py2 = y2 * CELL_SIZE + CELL_SIZE / 2;
      ctx.beginPath();
      ctx.moveTo(px1, py1);
      ctx.lineTo(px2, py2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw permanent walls
    ctx.strokeStyle = '#444455';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let y = 0; y < maze.height; y++) {
      for (let x = 0; x < maze.width; x++) {
        const cell = maze.cells[y][x];
        const px = x * CELL_SIZE;
        const py = y * CELL_SIZE;

        if (cell & 1) {
          // North
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + CELL_SIZE, py);
          ctx.stroke();
        }
        if (cell & 2) {
          // South
          ctx.beginPath();
          ctx.moveTo(px, py + CELL_SIZE);
          ctx.lineTo(px + CELL_SIZE, py + CELL_SIZE);
          ctx.stroke();
        }
        if (cell & 8) {
          // West
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px, py + CELL_SIZE);
          ctx.stroke();
        }
        if (cell & 4) {
          // East
          ctx.beginPath();
          ctx.moveTo(px + CELL_SIZE, py);
          ctx.lineTo(px + CELL_SIZE, py + CELL_SIZE);
          ctx.stroke();
        }
      }
    }

    // Draw treasure at center
    if (treasure) {
      const tx = treasure.x * CELL_SIZE + CELL_SIZE / 2;
      const ty = treasure.y * CELL_SIZE + CELL_SIZE / 2;
      const pulse = 1 + 0.2 * Math.sin(Date.now() / 200);
      const radius = (CELL_SIZE / 3) * pulse;

      ctx.fillStyle = '#ffd700';
      ctx.shadowColor = '#ffd700';
      ctx.shadowBlur = 20;
      ctx.beginPath();
      ctx.arc(tx, ty, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tx, ty, radius * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw players
    for (const [id, p] of Object.entries(players)) {
      const isFrozen = p.frozenUntil && p.frozenUntil > now;
      const isDisconnected = p.disconnectedAt !== null;

      ctx.save();
      ctx.translate(p.x, p.y);

      if (isFrozen) {
        ctx.fillStyle = 'rgba(100, 200, 255, 0.3)';
        ctx.beginPath();
        ctx.arc(0, 0, CELL_SIZE / 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#66ccff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, CELL_SIZE / 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isDisconnected) {
        ctx.fillStyle = 'rgba(100, 100, 100, 0.5)';
      } else {
        ctx.fillStyle = p.color;
      }

      ctx.shadowColor = p.color;
      ctx.shadowBlur = isDisconnected ? 0 : 15;
      ctx.beginPath();
      ctx.arc(0, 0, CELL_SIZE / 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.fillStyle = isDisconnected ? '#666666' : '#ffffff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(p.name, 0, CELL_SIZE / 3 + 4);

      if (p.sabotageUsesLeft !== undefined) {
        ctx.fillStyle = '#ff6b6b';
        ctx.font = '10px sans-serif';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`S:${p.sabotageUsesLeft}`, 0, -CELL_SIZE / 3 - 2);
      }

      ctx.restore();
    }

    // Local player highlight ring
    const localPlayer = players[playerId];
    if (localPlayer) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(localPlayer.x, localPlayer.y, CELL_SIZE / 3 + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [maze, players, sabotageEffects, treasure, playerId]);

  // Redraw whenever room state changes
  useEffect(() => {
    draw();
  }, [room, draw]);

  // Keyboard input handling
  useEffect(() => {
    if (roomStatus !== 'racing') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const now = Date.now();
      if (now - lastMoveRef.current < MOVE_THROTTLE_MS) return;

      let direction: 'n' | 's' | 'e' | 'w' | null = null;
      switch (e.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          direction = 'n';
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          direction = 's';
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          direction = 'w';
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          direction = 'e';
          break;
      }

      if (direction) {
        e.preventDefault();
        lastMoveRef.current = now;
        send({ type: 'move', direction });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [roomStatus, send]);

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

  if (!room || roomStatus !== 'racing') {
    return (
      <div className="flex flex-col items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-green-500"></div>
        <p className="mt-4 text-gray-400">Loading race…</p>
      </div>
    );
  }

  const canvasWidth = maze.width * CELL_SIZE;
  const canvasHeight = maze.height * CELL_SIZE;

  const connectedCount = Object.values(players).filter(
    (p: any) => !p.disconnectedAt
  ).length;

  return (
    <div className="max-w-4xl w-full flex flex-col items-center gap-4">
      <div className="flex items-center justify-between w-full px-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Maze Rush — Racing</h1>
          <p className="text-gray-400 text-sm">
            Reach the treasure at the center • Arrow keys / WASD to move
          </p>
        </div>
        <div className="text-right">
          <div className="text-gray-400 text-xs">Players: {connectedCount}</div>
          {winner && (
            <div className="text-yellow-400 font-bold text-sm mt-1">
              {players[winner]?.name || 'Someone'} wins!
            </div>
          )}
        </div>
      </div>

      {showWinner && (
        <div className="rounded-xl border border-yellow-500/30 bg-yellow-900/40 p-4 text-center mb-4">
          <h2 className="text-2xl font-bold text-yellow-300 mb-1">🏆 Race Finished!</h2>
          <p className="text-yellow-200 text-lg">
            {players[showWinner]?.name || 'Unknown'} reached the treasure first!
          </p>
          <p className="text-gray-400 text-sm mt-2">
            Refresh to return to the lobby.
          </p>
        </div>
      )}

      <div className="relative rounded-lg border border-gray-700 bg-black overflow-hidden shadow-xl">
        <canvas
          ref={canvasRef}
          width={canvasWidth}
          height={canvasHeight}
          className="block cursor-crosshair"
        />
      </div>

      <div className="flex items-center justify-between w-full px-4 text-xs text-gray-500">
        <div>
          <span className="mr-3">WASD / Arrow keys — Move</span>
        </div>
        <div className="text-right">
          Local player: <span className="text-white font-mono">You</span>
        </div>
      </div>
    </div>
  );
}
