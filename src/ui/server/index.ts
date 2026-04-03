/**
 * UI Server
 * Main entry point for the web dashboard server
 */

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { registerRoutes, isStopRequested, resetStopRequest } from './routes.js';
import { registerWebSocket, broadcast, closeAllConnections } from './websocket.js';
import { uiState, type LogEntry, type ProcessInfo } from './state.js';
import type { ProgressEvent } from '../../layers/orchestration/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Default port for the UI server
const DEFAULT_PORT = 3847;

let server: FastifyInstance | null = null;

export interface UIServerOptions {
  port?: number;
  host?: string;
}

/**
 * Start the UI server
 */
export async function startUIServer(options: UIServerOptions = {}): Promise<{ url: string; port: number }> {
  const port = options.port ?? DEFAULT_PORT;
  const host = options.host ?? 'localhost';

  server = Fastify({
    logger: false, // Disable fastify logging to avoid interference
  });

  // Register WebSocket plugin
  await server.register(fastifyWebsocket);

  // Serve static files from the built React app
  // When bundled, this file is at dist/cli/index.js, so go up one level to find ui-dist
  const staticPath = join(__dirname, '../ui-dist');
  await server.register(fastifyStatic, {
    root: staticPath,
    prefix: '/',
  });

  // Register REST API routes
  registerRoutes(server);

  // Register WebSocket handler
  registerWebSocket(server);

  // Handle SPA routing - serve index.html for non-API routes
  server.setNotFoundHandler(async (request, reply) => {
    if (!request.url.startsWith('/api') && !request.url.startsWith('/ws')) {
      return reply.sendFile('index.html');
    }
    return reply.status(404).send({ error: 'Not found' });
  });

  // Start server
  await server.listen({ port, host });

  const url = `http://${host}:${port}`;
  return { url, port };
}

/**
 * Stop the UI server
 */
export async function stopUIServer(): Promise<void> {
  if (server) {
    closeAllConnections();
    await server.close();
    server = null;
  }
  resetStopRequest();
}

/**
 * Initialize UI state for a new run
 */
export function initUIState(options: {
  runId: string;
  goal: string;
  maxGenerations: number;
  budget?: number;
  maxProcesses?: number;
  baseBranch?: string;
}): void {
  uiState.init(options);
}

/**
 * Emit a progress event to the UI
 */
export function emitProgressEvent(event: ProgressEvent): void {
  uiState.handleProgressEvent(event);
}

/**
 * Update token usage and cost
 */
export function updateCost(tokenUsage: { prompt: number; completion: number; total: number }, cost: number): void {
  uiState.updateCost(tokenUsage, cost);
}

/**
 * Update process list
 */
export function updateProcesses(processes: ProcessInfo[]): void {
  uiState.updateProcesses(processes);
}

/**
 * Add a log entry
 */
export function addLog(entry: LogEntry): void {
  uiState.addLog(entry);
}

/**
 * Mark the run as complete
 */
export function completeRun(success: boolean): void {
  uiState.complete(success);
}

/**
 * Check if stop was requested via UI
 */
export { isStopRequested };

/**
 * Broadcast arbitrary message to all clients
 */
export { broadcast };

// Re-export types
export type { LogEntry, ProcessInfo } from './state.js';
