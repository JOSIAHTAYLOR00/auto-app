/**
 * Execution Layer Types
 * Types for running commands and capturing results
 */

import type { UUID } from '../../core/types.js';

/**
 * A command to execute
 */
export interface Command {
  /** The command to run */
  command: string;

  /** Arguments */
  args?: string[];

  /** Working directory */
  cwd?: string;

  /** Environment variables */
  env?: Record<string, string>;

  /** Timeout in milliseconds */
  timeout?: number;

  /** Label for logging */
  label?: string;
}

/**
 * Result of command execution
 */
export interface ExecutionResult {
  /** Whether the command succeeded (exit code 0) */
  success: boolean;

  /** Exit code */
  exitCode: number;

  /** Standard output */
  stdout: string;

  /** Standard error */
  stderr: string;

  /** Duration in milliseconds */
  duration: number;

  /** Whether it timed out */
  timedOut: boolean;

  /** The command that was run */
  command: string;
}

/**
 * Build execution result
 */
export interface BuildResult extends ExecutionResult {
  type: 'build';

  /** Build artifacts produced */
  artifacts?: string[];

  /** Build warnings */
  warnings?: string[];

  /** Build errors */
  errors?: BuildError[];
}

/**
 * A build error
 */
export interface BuildError {
  file?: string;
  line?: number;
  column?: number;
  message: string;
  severity: 'error' | 'warning';
}

/**
 * Test execution result
 */
export interface TestResult extends ExecutionResult {
  type: 'test';

  /** Total number of tests */
  total: number;

  /** Passed tests */
  passed: number;

  /** Failed tests */
  failed: number;

  /** Skipped tests */
  skipped: number;

  /** Individual test results */
  tests?: TestCase[];

  /** Coverage information */
  coverage?: CoverageInfo;
}

/**
 * Individual test case result
 */
export interface TestCase {
  name: string;
  suite?: string;
  status: 'passed' | 'failed' | 'skipped';
  duration?: number;
  error?: string;
  stack?: string;
}

/**
 * Code coverage information
 */
export interface CoverageInfo {
  lines: CoverageMetric;
  statements: CoverageMetric;
  functions: CoverageMetric;
  branches: CoverageMetric;
}

/**
 * A coverage metric
 */
export interface CoverageMetric {
  total: number;
  covered: number;
  percentage: number;
}

/**
 * Execution context
 */
export interface ExecutionContext {
  /** Working directory */
  workDir: string;

  /** Git branch (if applicable) */
  branch?: string;

  /** Environment variables to add */
  env?: Record<string, string>;

  /** Default timeout */
  timeout?: number;
}

/**
 * Execution options
 */
export interface ExecutorOptions {
  /** Default timeout in ms */
  defaultTimeout?: number;

  /** Maximum output size to capture */
  maxOutputSize?: number;

  /** Whether to inherit parent env */
  inheritEnv?: boolean;
}
