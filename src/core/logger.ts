/**
 * Structured logging for ASEF
 * Uses pino for high-performance, structured logging
 */

import pino from 'pino';
import type { Logger as PinoLogger } from 'pino';

// ============================================================================
// Types
// ============================================================================

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogContext {
  experimentId?: string;
  goalId?: string;
  component?: string;
  [key: string]: unknown;
}

export interface Logger {
  trace(msg: string, context?: LogContext): void;
  debug(msg: string, context?: LogContext): void;
  info(msg: string, context?: LogContext): void;
  warn(msg: string, context?: LogContext): void;
  error(msg: string, error?: Error | unknown, context?: LogContext): void;
  fatal(msg: string, error?: Error | unknown, context?: LogContext): void;
  child(context: LogContext): Logger;
}

// ============================================================================
// Logger Configuration
// ============================================================================

export interface LoggerOptions {
  level?: LogLevel;
  pretty?: boolean;
  destination?: pino.DestinationStream;
}

const DEFAULT_OPTIONS: LoggerOptions = {
  level: 'info',
  pretty: process.env['NODE_ENV'] !== 'production',
};

// ============================================================================
// Logger Implementation
// ============================================================================

class ASEFLogger implements Logger {
  private readonly pino: PinoLogger;

  constructor(pinoInstance: PinoLogger) {
    this.pino = pinoInstance;
  }

  trace(msg: string, context?: LogContext): void {
    this.pino.trace(context ?? {}, msg);
  }

  debug(msg: string, context?: LogContext): void {
    this.pino.debug(context ?? {}, msg);
  }

  info(msg: string, context?: LogContext): void {
    this.pino.info(context ?? {}, msg);
  }

  warn(msg: string, context?: LogContext): void {
    this.pino.warn(context ?? {}, msg);
  }

  error(msg: string, error?: Error | unknown, context?: LogContext): void {
    const errorContext = this.formatError(error);
    this.pino.error({ ...context, ...errorContext }, msg);
  }

  fatal(msg: string, error?: Error | unknown, context?: LogContext): void {
    const errorContext = this.formatError(error);
    this.pino.fatal({ ...context, ...errorContext }, msg);
  }

  child(context: LogContext): Logger {
    return new ASEFLogger(this.pino.child(context));
  }

  private formatError(error?: Error | unknown): Record<string, unknown> {
    if (!error) return {};

    if (error instanceof Error) {
      const errorObj: Record<string, unknown> = {
        name: error.name,
        message: error.message,
        stack: error.stack,
      };

      const errorWithExtras = error as Error & { code?: string; context?: unknown };
      if (errorWithExtras.code) {
        errorObj['code'] = errorWithExtras.code;
      }
      if (errorWithExtras.context) {
        errorObj['context'] = errorWithExtras.context;
      }

      return { error: errorObj };
    }

    return { error };
  }
}

// ============================================================================
// Logger Factory
// ============================================================================

/**
 * Create a new logger instance
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  const pinoOptions: pino.LoggerOptions = {
    level: opts.level,
    base: {
      pid: undefined, // Don't include PID
      hostname: undefined, // Don't include hostname
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  let destination: pino.DestinationStream | undefined = opts.destination;

  // Use pino-pretty for development
  if (opts.pretty && !destination) {
    const transport = pino.transport({
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    });
    return new ASEFLogger(pino(pinoOptions, transport));
  }

  return new ASEFLogger(pino(pinoOptions, destination));
}

// ============================================================================
// Singleton Logger
// ============================================================================

let globalLogger: Logger | undefined;

/**
 * Get the global logger instance
 */
export function getLogger(): Logger {
  if (!globalLogger) {
    globalLogger = createLogger();
  }
  return globalLogger;
}

/**
 * Set the global logger instance
 */
export function setLogger(logger: Logger): void {
  globalLogger = logger;
}

/**
 * Configure the global logger
 */
export function configureLogger(options: LoggerOptions): void {
  globalLogger = createLogger(options);
}

// ============================================================================
// Convenience Functions
// ============================================================================

/**
 * Create a child logger with component context
 */
export function componentLogger(component: string, context?: LogContext): Logger {
  return getLogger().child({ component, ...context });
}

// ============================================================================
// Log Decorators / Helpers
// ============================================================================

/**
 * Log the start and end of an async operation
 */
export async function logOperation<T>(
  logger: Logger,
  operation: string,
  fn: () => Promise<T>,
  context?: LogContext
): Promise<T> {
  const startTime = Date.now();
  logger.debug(`Starting: ${operation}`, context);

  try {
    const result = await fn();
    const duration = Date.now() - startTime;
    logger.debug(`Completed: ${operation}`, { ...context, durationMs: duration });
    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    logger.error(`Failed: ${operation}`, error, { ...context, durationMs: duration });
    throw error;
  }
}

/**
 * Create a progress logger for iterative operations
 */
export interface ProgressLogger {
  start(total: number, message?: string): void;
  update(current: number, message?: string): void;
  complete(message?: string): void;
  fail(error: Error, message?: string): void;
}

export function createProgressLogger(logger: Logger, operation: string): ProgressLogger {
  let total = 0;
  let startTime = 0;

  return {
    start(t: number, message?: string) {
      total = t;
      startTime = Date.now();
      logger.info(message ?? `Starting ${operation}`, { operation, total });
    },

    update(current: number, message?: string) {
      const progress = total > 0 ? (current / total) * 100 : 0;
      logger.debug(message ?? `Progress: ${operation}`, {
        operation,
        current,
        total,
        progress: `${progress.toFixed(1)}%`,
      });
    },

    complete(message?: string) {
      const duration = Date.now() - startTime;
      logger.info(message ?? `Completed ${operation}`, {
        operation,
        total,
        durationMs: duration,
      });
    },

    fail(error: Error, message?: string) {
      const duration = Date.now() - startTime;
      logger.error(message ?? `Failed ${operation}`, error, {
        operation,
        durationMs: duration,
      });
    },
  };
}
