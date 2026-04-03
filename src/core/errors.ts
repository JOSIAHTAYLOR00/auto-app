/**
 * Custom error types for ASEF
 * Provides structured, informative errors throughout the framework
 */

/**
 * Base error class for all ASEF errors
 */
export class ASEFError extends Error {
  public readonly code: string;
  public readonly context?: Record<string, unknown>;

  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message);
    this.name = 'ASEFError';
    this.code = code;
    this.context = context;
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      context: this.context,
    };
  }
}

// ============================================================================
// Configuration Errors
// ============================================================================

export class ConfigError extends ASEFError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, 'CONFIG_ERROR', context);
    this.name = 'ConfigError';
  }
}

export class ConfigNotFoundError extends ConfigError {
  constructor(searchPaths: string[]) {
    super(`Configuration file not found. Searched: ${searchPaths.join(', ')}`, {
      searchPaths,
    });
    this.name = 'ConfigNotFoundError';
  }
}

export class ConfigValidationError extends ConfigError {
  public readonly validationErrors: string[];

  constructor(errors: string[]) {
    super(`Invalid configuration: ${errors.join('; ')}`, { errors });
    this.name = 'ConfigValidationError';
    this.validationErrors = errors;
  }
}

// ============================================================================
// LLM Errors
// ============================================================================

export class LLMError extends ASEFError {
  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message, code, context);
    this.name = 'LLMError';
  }
}

export class LLMAuthenticationError extends LLMError {
  constructor(provider: string) {
    super(`Authentication failed for provider: ${provider}. Check your API key.`, 'LLM_AUTH_ERROR', {
      provider,
    });
    this.name = 'LLMAuthenticationError';
  }
}

export class LLMRateLimitError extends LLMError {
  public readonly retryAfter?: number;

  constructor(provider: string, retryAfter?: number) {
    super(
      `Rate limit exceeded for provider: ${provider}${retryAfter ? `. Retry after ${retryAfter}s` : ''}`,
      'LLM_RATE_LIMIT',
      { provider, retryAfter }
    );
    this.name = 'LLMRateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class LLMTimeoutError extends LLMError {
  constructor(provider: string, timeout: number) {
    super(`Request timed out after ${timeout}ms for provider: ${provider}`, 'LLM_TIMEOUT', {
      provider,
      timeout,
    });
    this.name = 'LLMTimeoutError';
  }
}

export class LLMResponseError extends LLMError {
  constructor(message: string, provider: string, response?: unknown) {
    super(message, 'LLM_RESPONSE_ERROR', { provider, response });
    this.name = 'LLMResponseError';
  }
}

// ============================================================================
// Execution Errors
// ============================================================================

export class ExecutionError extends ASEFError {
  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message, code, context);
    this.name = 'ExecutionError';
  }
}

export class CommandFailedError extends ExecutionError {
  public readonly exitCode: number;
  public readonly stderr: string;

  constructor(command: string, exitCode: number, stderr: string) {
    super(`Command failed with exit code ${exitCode}: ${command}`, 'COMMAND_FAILED', {
      command,
      exitCode,
      stderr: stderr.slice(0, 500), // Truncate for context
    });
    this.name = 'CommandFailedError';
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export class CommandTimeoutError extends ExecutionError {
  constructor(command: string, timeout: number) {
    super(`Command timed out after ${timeout}ms: ${command}`, 'COMMAND_TIMEOUT', {
      command,
      timeout,
    });
    this.name = 'CommandTimeoutError';
  }
}

export class SandboxError extends ExecutionError {
  constructor(message: string, strategy: string) {
    super(message, 'SANDBOX_ERROR', { strategy });
    this.name = 'SandboxError';
  }
}

// ============================================================================
// Git Errors
// ============================================================================

export class GitError extends ASEFError {
  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message, code, context);
    this.name = 'GitError';
  }
}

export class GitNotFoundError extends GitError {
  constructor(path: string) {
    super(`Git repository not found at: ${path}`, 'GIT_NOT_FOUND', { path });
    this.name = 'GitNotFoundError';
  }
}

export class GitBranchError extends GitError {
  constructor(message: string, branch: string) {
    super(message, 'GIT_BRANCH_ERROR', { branch });
    this.name = 'GitBranchError';
  }
}

export class GitDirtyWorkingTreeError extends GitError {
  constructor(path: string) {
    super('Working tree has uncommitted changes. Commit or stash them first.', 'GIT_DIRTY', {
      path,
    });
    this.name = 'GitDirtyWorkingTreeError';
  }
}

// ============================================================================
// Experiment Errors
// ============================================================================

export class ExperimentError extends ASEFError {
  public readonly experimentId?: string;

  constructor(message: string, code: string, experimentId?: string, context?: Record<string, unknown>) {
    super(message, code, { ...context, experimentId });
    this.name = 'ExperimentError';
    this.experimentId = experimentId;
  }
}

export class ExperimentFailedError extends ExperimentError {
  constructor(experimentId: string, reason: string) {
    super(`Experiment ${experimentId} failed: ${reason}`, 'EXPERIMENT_FAILED', experimentId, {
      reason,
    });
    this.name = 'ExperimentFailedError';
  }
}

export class NoImprovementError extends ExperimentError {
  constructor(experimentId: string, baselineScore: number, experimentScore: number) {
    super(
      `Experiment ${experimentId} did not improve: baseline=${baselineScore.toFixed(3)}, experiment=${experimentScore.toFixed(3)}`,
      'NO_IMPROVEMENT',
      experimentId,
      { baselineScore, experimentScore }
    );
    this.name = 'NoImprovementError';
  }
}

// ============================================================================
// Evaluation Errors
// ============================================================================

export class EvaluationError extends ASEFError {
  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message, code, context);
    this.name = 'EvaluationError';
  }
}

export class MetricError extends EvaluationError {
  constructor(metric: string, reason: string) {
    super(`Metric '${metric}' failed: ${reason}`, 'METRIC_ERROR', { metric, reason });
    this.name = 'MetricError';
  }
}

export class TestFailedError extends EvaluationError {
  public readonly failedTests: number;
  public readonly totalTests: number;

  constructor(failedTests: number, totalTests: number) {
    super(`${failedTests}/${totalTests} tests failed`, 'TESTS_FAILED', {
      failedTests,
      totalTests,
    });
    this.name = 'TestFailedError';
    this.failedTests = failedTests;
    this.totalTests = totalTests;
  }
}

// ============================================================================
// Safety Errors
// ============================================================================

export class SafetyError extends ASEFError {
  constructor(message: string, code: string, context?: Record<string, unknown>) {
    super(message, code, context);
    this.name = 'SafetyError';
  }
}

export class ForbiddenPathError extends SafetyError {
  constructor(path: string, pattern: string) {
    super(`Attempted to modify forbidden path: ${path} (matched pattern: ${pattern})`, 'FORBIDDEN_PATH', {
      path,
      pattern,
    });
    this.name = 'ForbiddenPathError';
  }
}

export class TooManyChangesError extends SafetyError {
  constructor(changesCount: number, maxAllowed: number) {
    super(
      `Too many file changes: ${changesCount} (max allowed: ${maxAllowed})`,
      'TOO_MANY_CHANGES',
      { changesCount, maxAllowed }
    );
    this.name = 'TooManyChangesError';
  }
}

export class HumanApprovalRequiredError extends SafetyError {
  public readonly changes: string[];

  constructor(reason: string, changes: string[]) {
    super(`Human approval required: ${reason}`, 'HUMAN_APPROVAL_REQUIRED', { reason, changes });
    this.name = 'HumanApprovalRequiredError';
    this.changes = changes;
  }
}

// ============================================================================
// Utility Functions
// ============================================================================

export function isASEFError(error: unknown): error is ASEFError {
  return error instanceof ASEFError;
}

export function wrapError(error: unknown, message?: string): ASEFError {
  if (error instanceof ASEFError) {
    return error;
  }

  if (error instanceof Error) {
    return new ASEFError(message ?? error.message, 'UNKNOWN_ERROR', {
      originalError: error.name,
      originalMessage: error.message,
    });
  }

  return new ASEFError(message ?? String(error), 'UNKNOWN_ERROR', {
    originalError: error,
  });
}
