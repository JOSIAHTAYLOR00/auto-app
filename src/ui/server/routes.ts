/**
 * REST API Routes
 * Provides HTTP endpoints for the dashboard
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { uiState } from './state.js';
import { processManager } from '../../utils/process-manager.js';

// Flag to signal stop request
let stopRequested = false;

export function isStopRequested(): boolean {
  return stopRequested;
}

export function resetStopRequest(): void {
  stopRequested = false;
}

/**
 * Register REST API routes
 */
export function registerRoutes(app: FastifyInstance): void {
  // Get full current state
  app.get('/api/state', async (_request: FastifyRequest, _reply: FastifyReply) => {
    return uiState.getState();
  });

  // Get experiments list
  app.get('/api/experiments', async (_request: FastifyRequest, _reply: FastifyReply) => {
    const state = uiState.getState();
    return {
      experiments: state.experiments,
      bestScore: state.bestScore,
      bestExperimentId: state.bestExperimentId,
    };
  });

  // Get logs with pagination
  app.get('/api/logs', async (request: FastifyRequest<{
    Querystring: { limit?: string; offset?: string; level?: string };
  }>, _reply: FastifyReply) => {
    const state = uiState.getState();
    const limit = parseInt(request.query.limit ?? '100', 10);
    const offset = parseInt(request.query.offset ?? '0', 10);
    const level = request.query.level;

    let logs = state.logs;
    if (level) {
      logs = logs.filter(log => log.level === level);
    }

    return {
      logs: logs.slice(offset, offset + limit),
      total: logs.length,
      offset,
      limit,
    };
  });

  // Get process list
  app.get('/api/processes', async (_request: FastifyRequest, _reply: FastifyReply) => {
    const state = uiState.getState();
    return {
      processes: processManager.getProcesses(),
      count: processManager.count,
      maxProcesses: state.maxProcesses,
    };
  });

  // Kill a specific process
  app.post('/api/processes/:pid/kill', async (request: FastifyRequest<{
    Params: { pid: string };
  }>, reply: FastifyReply) => {
    const pid = parseInt(request.params.pid, 10);
    if (isNaN(pid)) {
      return reply.status(400).send({ error: 'Invalid PID' });
    }

    const success = processManager.killProcess(pid);
    return { pid, success };
  });

  // Stop the current run
  app.post('/api/stop', async (_request: FastifyRequest, _reply: FastifyReply) => {
    stopRequested = true;
    // Kill all child processes immediately
    processManager.killAll('SIGTERM');

    // Force kill after 3 seconds if still running
    setTimeout(() => {
      if (processManager.count > 0) {
        processManager.killAll('SIGKILL');
      }
    }, 3000);

    // Also send SIGINT to self to trigger graceful shutdown
    // This will interrupt any in-progress operations
    setTimeout(() => {
      if (stopRequested) {
        process.kill(process.pid, 'SIGINT');
      }
    }, 5000);

    return { success: true, message: 'Stop requested - will force kill in 5s if needed' };
  });

  // Health check
  app.get('/api/health', async (_request: FastifyRequest, _reply: FastifyReply) => {
    return { status: 'ok', timestamp: Date.now() };
  });
}
