/**
 * Baseline Types
 * Types for capturing and comparing project state before/after experiments
 */

/**
 * Result of running a command (build, typecheck, lint, etc.)
 */
export interface CommandResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  duration: number;
}

/**
 * Build baseline state
 */
export interface BuildBaseline {
  success: boolean;
  exitCode: number;
  errors: string[];
  duration: number;
}

/**
 * TypeScript type checking baseline
 */
export interface TypecheckBaseline {
  success: boolean;
  exitCode: number;
  errorCount: number;
  errors: TypecheckError[];
  duration: number;
}

export interface TypecheckError {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
}

/**
 * Individual test result
 */
export interface TestResult {
  name: string;
  file: string;
  status: 'passed' | 'failed' | 'skipped' | 'pending';
  duration?: number;
  error?: string;
}

/**
 * Test suite baseline
 */
export interface TestBaseline {
  framework: 'vitest' | 'jest' | 'playwright' | 'mocha' | 'unknown';
  success: boolean;
  exitCode: number;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  duration: number;
  /** List of test names/IDs that were passing */
  passingTests: string[];
  /** List of test names/IDs that were failing (pre-existing failures) */
  failingTests: string[];
  /** Detailed results if available */
  results?: TestResult[];
}

/**
 * Lint baseline
 */
export interface LintBaseline {
  success: boolean;
  exitCode: number;
  errorCount: number;
  warningCount: number;
  fixableCount: number;
  duration: number;
}

/**
 * Complete baseline snapshot of project state
 */
export interface Baseline {
  /** Unique ID for this baseline */
  id: string;
  /** When baseline was captured */
  capturedAt: string;
  /** Run ID this baseline belongs to */
  runId: string;
  /** Project root path */
  projectRoot: string;
  /** Git commit hash at time of capture */
  gitCommit?: string;
  /** Git branch at time of capture */
  gitBranch?: string;
  /** Build state */
  build?: BuildBaseline;
  /** TypeScript typecheck state */
  typecheck?: TypecheckBaseline;
  /** Test state */
  tests?: TestBaseline;
  /** Lint state */
  lint?: LintBaseline;
}

/**
 * A single regression (something that was working, now broken)
 */
export interface Regression {
  type: 'build' | 'typecheck' | 'test' | 'lint';
  severity: 'error' | 'warning';
  description: string;
  details?: string;
  /** For test regressions, which tests broke */
  affectedTests?: string[];
  /** For typecheck regressions, which errors are new */
  newErrors?: TypecheckError[];
}

/**
 * Result of comparing current state to baseline
 */
export interface RegressionReport {
  /** Whether any regressions were detected */
  hasRegressions: boolean;
  /** List of regressions found */
  regressions: Regression[];
  /** Summary for LLM context */
  summary: string;
  /** Current state for comparison */
  currentState: {
    build?: BuildBaseline;
    typecheck?: TypecheckBaseline;
    tests?: TestBaseline;
    lint?: LintBaseline;
  };
  /** Time taken to run checks */
  duration: number;
}

/**
 * Options for capturing baseline
 */
export interface CaptureOptions {
  /** Run build check */
  build?: boolean;
  /** Run typecheck */
  typecheck?: boolean;
  /** Run tests */
  tests?: boolean;
  /** Run lint */
  lint?: boolean;
  /** Timeout for each command (ms) */
  timeout?: number;
  /** Custom build command (defaults to config) */
  buildCommand?: string;
  /** Custom test command (defaults to config) */
  testCommand?: string;
  /** Custom typecheck command */
  typecheckCommand?: string;
  /** Custom lint command */
  lintCommand?: string;
}
