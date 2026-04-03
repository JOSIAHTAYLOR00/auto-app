/**
 * WebSocket Handler
 * Manages WebSocket connections and broadcasts events to clients
 */

import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';
import { uiState, type LogEntry } from './state.js';
import { processManager } from '../../utils/process-manager.js';
import type { ProgressEvent } from '../../layers/orchestration/index.js';

interface WebSocketMessage {
  type: string;
  payload?: unknown;
}

const connections = new Set<WebSocket>();

/**
 * Broadcast message to all connected clients
 */
export function broadcast(message: WebSocketMessage): void {
  const data = JSON.stringify(message);
  for (const ws of connections) {
    if (ws.readyState === 1) { // WebSocket.OPEN
      ws.send(data);
    }
  }
}

/**
 * Register WebSocket routes
 */
export function registerWebSocket(app: FastifyInstance): void {
  app.get('/ws', { websocket: true }, (socket, _req) => {
    connections.add(socket);

    // Send initial state
    socket.send(JSON.stringify({
      type: 'init',
      payload: uiState.getState(),
    }));

    // Handle incoming messages
    socket.on('message', (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString()) as WebSocketMessage;
        handleMessage(socket, message);
      } catch {
        // Ignore invalid messages
      }
    });

    // Handle disconnection
    socket.on('close', () => {
      connections.delete(socket);
    });

    socket.on('error', () => {
      connections.delete(socket);
    });
  });

  // Subscribe to state changes
  uiState.on('event', (event: ProgressEvent) => {
    broadcast({ type: 'progress', payload: event });
  });

  uiState.on('update', (update: Partial<ReturnType<typeof uiState.getState>>) => {
    broadcast({ type: 'state', payload: update });
  });

  uiState.on('log', (entry: LogEntry) => {
    broadcast({ type: 'log', payload: entry });
  });

  uiState.on('processChange', (processes) => {
    broadcast({ type: 'processes', payload: processes });
  });
}

/**
 * Handle incoming WebSocket messages
 */
function handleMessage(socket: WebSocket, message: WebSocketMessage): void {
  switch (message.type) {
    case 'ping':
      socket.send(JSON.stringify({ type: 'pong' }));
      break;

    case 'getState':
      socket.send(JSON.stringify({
        type: 'state',
        payload: uiState.getState(),
      }));
      break;

    case 'killProcess':
      const pid = message.payload as number;
      if (typeof pid === 'number') {
        const success = processManager.killProcess(pid);
        socket.send(JSON.stringify({
          type: 'killResult',
          payload: { pid, success },
        }));
      }
      break;

    default:
      // Unknown message type
      break;
  }
}

/**
 * Get count of connected clients
 */
export function getConnectionCount(): number {
  return connections.size;
}

/**
 * Close all connections
 */
export function closeAllConnections(): void {
  for (const ws of connections) {
    ws.close();
  }
  connections.clear();
}
