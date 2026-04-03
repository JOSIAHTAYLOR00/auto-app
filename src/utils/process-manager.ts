/**
 * Process Manager
 * Tracks, limits, and cleans up child processes
 */

import { type ChildProcess } from 'node:child_process';
import { componentLogger, type Logger } from '../core/logger.js';

export interface ProcessManagerOptions {
  maxProcesses?: number;
  cleanupOnExit?: boolean;
  logger?: Logger;
}

export interface ProcessInfo {
  pid: number;
  command: string;
  startTime: number;
}

/**
 * Singleton process manager to track all spawned processes
 */
interface TrackedProcess {
  proc: ChildProcess;
  command: string;
  startTime: number;
}

class ProcessManager {
  private processes: Map<number, TrackedProcess> = new Map();
  private waiting: Array<() => void> = [];
  private maxProcesses: number = 10;
  private cleanupOnExit: boolean = true;
  private logger: Logger;
  private initialized: boolean = false;

  constructor() {
    this.logger = componentLogger('process-manager');
  }

  /**
   * Initialize the process manager with options
   */
  init(options: ProcessManagerOptions = {}): void {
    if (this.initialized) return;

    this.maxProcesses = options.maxProcesses ?? 10;
    this.cleanupOnExit = options.cleanupOnExit ?? true;
    if (options.logger) this.logger = options.logger;

    if (this.cleanupOnExit) {
      this.setupExitHandlers();
    }

    this.initialized = true;
    this.logger.info('Process manager initialized', {
      maxProcesses: this.maxProcesses,
      cleanupOnExit: this.cleanupOnExit,
    });
  }

  /**
   * Register a child process for tracking
   * Returns a promise that resolves when a slot is available
   */
  async acquire(): Promise<void> {
    if (this.processes.size < this.maxProcesses) {
      return;
    }

    // Wait for a slot to open
    this.logger.debug('Waiting for process slot', {
      current: this.processes.size,
      max: this.maxProcesses,
      waiting: this.waiting.length,
    });

    return new Promise((resolve) => {
      this.waiting.push(resolve);
    });
  }

  /**
   * Register a process after spawning
   */
  register(proc: ChildProcess, command: string = 'unknown'): void {
    if (!proc.pid) {
      this.logger.warn('Cannot register process without PID');
      return;
    }

    this.processes.set(proc.pid, {
      proc,
      command,
      startTime: Date.now(),
    });

    this.logger.debug('Process registered', {
      pid: proc.pid,
      command,
      total: this.processes.size,
    });

    // Handle process exit
    proc.on('exit', () => {
      this.unregister(proc.pid!);
    });

    proc.on('error', () => {
      this.unregister(proc.pid!);
    });
  }

  /**
   * Unregister a process (called on exit)
   */
  private unregister(pid: number): void {
    this.processes.delete(pid);

    this.logger.debug('Process unregistered', {
      pid,
      remaining: this.processes.size,
    });

    // Release a waiting caller if any
    const next = this.waiting.shift();
    if (next) {
      next();
    }
  }

  /**
   * Get current process count
   */
  get count(): number {
    return this.processes.size;
  }

  /**
   * Kill all tracked processes (and their child processes via process groups)
   */
  killAll(signal: NodeJS.Signals = 'SIGTERM'): void {
    this.logger.info('Killing all processes', {
      count: this.processes.size,
      signal,
    });

    for (const [pid, tracked] of this.processes) {
      try {
        // Kill the entire process group (negative PID) on Unix
        // This ensures child processes spawned by shells are also killed
        if (process.platform !== 'win32') {
          try {
            process.kill(-pid, signal);
          } catch {
            // Fallback to killing just the process
            tracked.proc.kill(signal);
          }
        } else {
          tracked.proc.kill(signal);
        }
        this.logger.debug('Killed process', { pid });
      } catch (error) {
        this.logger.debug('Failed to kill process', { pid, error });
      }
    }

    // Force kill after 5 seconds if still running
    if (signal !== 'SIGKILL') {
      setTimeout(() => {
        for (const [pid, tracked] of this.processes) {
          try {
            if (process.platform !== 'win32') {
              try {
                process.kill(-pid, 'SIGKILL');
              } catch {
                tracked.proc.kill('SIGKILL');
              }
            } else {
              tracked.proc.kill('SIGKILL');
            }
          } catch {
            // Ignore
          }
        }
        this.processes.clear();
      }, 5000);
    } else {
      this.processes.clear();
    }
  }

  /**
   * Kill a specific process by PID (and its children via process group)
   */
  killProcess(pid: number, signal: NodeJS.Signals = 'SIGTERM'): boolean {
    const tracked = this.processes.get(pid);
    if (!tracked) {
      this.logger.warn('Process not found', { pid });
      return false;
    }

    try {
      // Kill entire process group on Unix
      if (process.platform !== 'win32') {
        try {
          process.kill(-pid, signal);
        } catch {
          tracked.proc.kill(signal);
        }
      } else {
        tracked.proc.kill(signal);
      }
      this.logger.info('Killed process', { pid, signal });
      return true;
    } catch (error) {
      this.logger.error('Failed to kill process', { pid, error });
      return false;
    }
  }

  /**
   * Get list of all tracked processes
   */
  getProcesses(): ProcessInfo[] {
    const result: ProcessInfo[] = [];
    for (const [pid, tracked] of this.processes) {
      result.push({
        pid,
        command: tracked.command,
        startTime: tracked.startTime,
      });
    }
    return result;
  }

  /**
   * Get max processes limit
   */
  get maxLimit(): number {
    return this.maxProcesses;
  }

  /**
   * Setup exit handlers to clean up processes
   */
  private setupExitHandlers(): void {
    const cleanup = () => {
      if (this.processes.size > 0) {
        this.logger.info('Cleaning up child processes on exit');
        this.killAll('SIGTERM');
      }
    };

    // Handle various exit scenarios
    process.on('exit', cleanup);
    process.on('SIGINT', () => {
      cleanup();
      process.exit(130);
    });
    process.on('SIGTERM', () => {
      cleanup();
      process.exit(143);
    });
    process.on('uncaughtException', (error) => {
      this.logger.error('Uncaught exception, cleaning up', { error: error.message });
      cleanup();
      process.exit(1);
    });
    process.on('unhandledRejection', (reason) => {
      this.logger.error('Unhandled rejection, cleaning up', { reason: String(reason) });
      cleanup();
      process.exit(1);
    });
  }
}

// Export singleton instance
export const processManager = new ProcessManager();

/**
 * Initialize the process manager (call once at startup)
 */
export function initProcessManager(options?: ProcessManagerOptions): void {
  processManager.init(options);
}
