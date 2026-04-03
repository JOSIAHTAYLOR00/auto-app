/**
 * Baseline Capture
 * Captures the current state of the project (build, tests, typecheck, lint)
 */

import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { componentLogger } from '../../core/logger.js';
import type {
  Baseline,
  BuildBaseline,
  TypecheckBaseline,
  TypecheckError,
  TestBaseline,
  LintBaseline,
  CommandResult,
  CaptureOptions,
} from './types.js';
import { parseTestOutput, detectTestFramework } from './parsers/index.js';

const logger = componentLogger('baseline');

const BASELINE_FILE = '.asef/baseline.json';
const DEFAULT_TIMEOUT = 300000; // 5 minutes

/**
 * Run a shell command and capture output
 */
async function runCommand(
  command: string,
  cwd: string,
  timeout: number = DEFAULT_TIMEOUT
): Promise<CommandResult> {
  const startTime = Date.now();

  return new Promise((resolve) => {
    const parts = command.split(' ');
    const cmd = parts[0];
    const args = parts.slice(1);

    let stdout = '';
    let stderr = '';

    const proc = spawn(cmd, args, {
      cwd,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '0', CI: 'true' },
    });

    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      resolve({
        success: false,
        exitCode: -1,
        stdout,
        stderr: stderr + '\n[TIMEOUT]',
        duration: Date.now() - startTime,
      });
    }, timeout);

    proc.stdout?.on('data', (data) => {
      stdout += data.toString();
    });

    proc.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        success: code === 0,
        exitCode: code ?? -1,
        stdout,
        stderr,
        duration: Date.now() - startTime,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        success: false,
        exitCode: -1,
        stdout,
        stderr: err.message,
        duration: Date.now() - startTime,
      });
    });
  });
}

/**
 * Capture build state
 */
async function captureBuild(
  projectRoot: string,
  command: string,
  timeout: number
): Promise<BuildBaseline> {
  logger.info('Capturing build baseline...', { command });

  const result = await runCommand(command, projectRoot, timeout);

  // Extract error messages from output
  const errors: string[] = [];
  const combinedOutput = result.stdout + '\n' + result.stderr;

  // Common error patterns
  const errorLines = combinedOutput.split('\n').filter((line) => {
    const lower = line.toLowerCase();
    return (
      lower.includes('error') ||
      lower.includes('failed') ||
      lower.includes('cannot find') ||
      lower.includes('is not defined')
    );
  });

  errors.push(...errorLines.slice(0, 20)); // Limit to first 20 errors

  return {
    success: result.success,
    exitCode: result.exitCode,
    errors,
    duration: result.duration,
  };
}

/**
 * Capture TypeScript typecheck state
 */
async function captureTypecheck(
  projectRoot: string,
  command: string,
  timeout: number
): Promise<TypecheckBaseline> {
  logger.info('Capturing typecheck baseline...', { command });

  const result = await runCommand(command, projectRoot, timeout);

  const errors: TypecheckError[] = [];
  const combinedOutput = result.stdout + '\n' + result.stderr;

  // Parse TypeScript error format: file(line,col): error TSxxxx: message
  const errorRegex = /([^(\s]+)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)/g;
  let match;

  while ((match = errorRegex.exec(combinedOutput)) !== null) {
    errors.push({
      file: match[1],
      line: parseInt(match[2], 10),
      column: parseInt(match[3], 10),
      code: match[4],
      message: match[5],
    });
  }

  // Also try the alternative format: file:line:col - error TSxxxx: message
  const altRegex = /([^:\s]+):(\d+):(\d+)\s*-\s*error\s+(TS\d+):\s*(.+)/g;
  while ((match = altRegex.exec(combinedOutput)) !== null) {
    errors.push({
      file: match[1],
      line: parseInt(match[2], 10),
      column: parseInt(match[3], 10),
      code: match[4],
      message: match[5],
    });
  }

  return {
    success: result.success,
    exitCode: result.exitCode,
    errorCount: errors.length,
    errors,
    duration: result.duration,
  };
}

/**
 * Capture test state
 */
async function captureTests(
  projectRoot: string,
  command: string,
  timeout: number
): Promise<TestBaseline> {
  const framework = detectTestFramework(projectRoot);
  logger.info('Capturing test baseline...', { command, framework });

  // Modify command to output JSON if possible
  let jsonCommand = command;
  let jsonOutputFile: string | undefined;

  if (framework === 'vitest') {
    jsonOutputFile = join(projectRoot, '.asef', 'test-results.json');
    jsonCommand = `${command} --reporter=json --outputFile="${jsonOutputFile}"`;
  } else if (framework === 'jest') {
    jsonOutputFile = join(projectRoot, '.asef', 'test-results.json');
    jsonCommand = `${command} --json --outputFile="${jsonOutputFile}"`;
  }

  const result = await runCommand(jsonCommand, projectRoot, timeout);

  // Try to parse JSON output
  let parsed = parseTestOutput(
    framework,
    result.stdout,
    result.stderr,
    jsonOutputFile
  );

  // If parsing failed, fall back to basic info
  if (!parsed) {
    parsed = {
      framework,
      total: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      passingTests: [],
      failingTests: [],
    };

    // Try to extract basic counts from output
    const output = result.stdout + result.stderr;

    // Vitest/Jest format: "Tests: X passed, Y failed, Z total"
    const testsMatch = output.match(/Tests?:\s*(\d+)\s*passed.*?(\d+)\s*failed.*?(\d+)\s*total/i);
    if (testsMatch) {
      parsed.passed = parseInt(testsMatch[1], 10);
      parsed.failed = parseInt(testsMatch[2], 10);
      parsed.total = parseInt(testsMatch[3], 10);
    }

    // Alternative: "X passing, Y failing"
    const altMatch = output.match(/(\d+)\s*passing.*?(\d+)\s*failing/i);
    if (altMatch) {
      parsed.passed = parseInt(altMatch[1], 10);
      parsed.failed = parseInt(altMatch[2], 10);
      parsed.total = parsed.passed + parsed.failed;
    }
  }

  return {
    ...parsed,
    success: result.success,
    exitCode: result.exitCode,
    duration: result.duration,
  };
}

/**
 * Capture lint state
 */
async function captureLint(
  projectRoot: string,
  command: string,
  timeout: number
): Promise<LintBaseline> {
  logger.info('Capturing lint baseline...', { command });

  const result = await runCommand(command, projectRoot, timeout);

  let errorCount = 0;
  let warningCount = 0;
  let fixableCount = 0;

  const output = result.stdout + result.stderr;

  // ESLint format: "X errors and Y warnings"
  const eslintMatch = output.match(/(\d+)\s*errors?\s*and\s*(\d+)\s*warnings?/i);
  if (eslintMatch) {
    errorCount = parseInt(eslintMatch[1], 10);
    warningCount = parseInt(eslintMatch[2], 10);
  }

  // Alternative: "X problems (Y errors, Z warnings)"
  const problemsMatch = output.match(/(\d+)\s*problems?\s*\((\d+)\s*errors?,\s*(\d+)\s*warnings?\)/i);
  if (problemsMatch) {
    errorCount = parseInt(problemsMatch[2], 10);
    warningCount = parseInt(problemsMatch[3], 10);
  }

  // Fixable count
  const fixableMatch = output.match(/(\d+)\s*errors?\s*and\s*\d+\s*warnings?\s*potentially\s*fixable/i);
  if (fixableMatch) {
    fixableCount = parseInt(fixableMatch[1], 10);
  }

  return {
    success: result.success,
    exitCode: result.exitCode,
    errorCount,
    warningCount,
    fixableCount,
    duration: result.duration,
  };
}

/**
 * Detect available commands from package.json
 */
function detectCommands(projectRoot: string): {
  build?: string;
  test?: string;
  typecheck?: string;
  lint?: string;
} {
  const pkgPath = join(projectRoot, 'package.json');
  if (!existsSync(pkgPath)) {
    return {};
  }

  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
    const scripts = pkg.scripts || {};

    return {
      build: scripts.build ? 'npm run build' : undefined,
      test: scripts.test ? 'npm test' : undefined,
      typecheck:
        scripts.typecheck || scripts['type-check']
          ? `npm run ${scripts.typecheck ? 'typecheck' : 'type-check'}`
          : existsSync(join(projectRoot, 'tsconfig.json'))
          ? 'npx tsc --noEmit'
          : undefined,
      lint: scripts.lint ? 'npm run lint' : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Get current git info
 */
async function getGitInfo(projectRoot: string): Promise<{ commit?: string; branch?: string }> {
  try {
    const commitResult = await runCommand('git rev-parse HEAD', projectRoot, 5000);
    const branchResult = await runCommand('git rev-parse --abbrev-ref HEAD', projectRoot, 5000);

    return {
      commit: commitResult.success ? commitResult.stdout.trim() : undefined,
      branch: branchResult.success ? branchResult.stdout.trim() : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Capture complete baseline state
 */
export async function captureBaseline(
  projectRoot: string,
  runId: string,
  options: CaptureOptions = {}
): Promise<Baseline> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const detected = detectCommands(projectRoot);

  const baseline: Baseline = {
    id: randomUUID(),
    capturedAt: new Date().toISOString(),
    runId,
    projectRoot,
  };

  // Get git info
  const gitInfo = await getGitInfo(projectRoot);
  baseline.gitCommit = gitInfo.commit;
  baseline.gitBranch = gitInfo.branch;

  // Capture build baseline
  if (options.build !== false) {
    const buildCmd = options.buildCommand ?? detected.build;
    if (buildCmd) {
      baseline.build = await captureBuild(projectRoot, buildCmd, timeout);
      logger.info('Build baseline captured', {
        success: baseline.build.success,
        errors: baseline.build.errors.length,
      });
    }
  }

  // Capture typecheck baseline
  if (options.typecheck !== false) {
    const typecheckCmd = options.typecheckCommand ?? detected.typecheck;
    if (typecheckCmd) {
      baseline.typecheck = await captureTypecheck(projectRoot, typecheckCmd, timeout);
      logger.info('Typecheck baseline captured', {
        success: baseline.typecheck.success,
        errorCount: baseline.typecheck.errorCount,
      });
    }
  }

  // Capture test baseline
  if (options.tests !== false) {
    const testCmd = options.testCommand ?? detected.test;
    if (testCmd) {
      baseline.tests = await captureTests(projectRoot, testCmd, timeout);
      logger.info('Test baseline captured', {
        success: baseline.tests.success,
        passed: baseline.tests.passed,
        failed: baseline.tests.failed,
      });
    }
  }

  // Capture lint baseline
  if (options.lint !== false) {
    const lintCmd = options.lintCommand ?? detected.lint;
    if (lintCmd) {
      baseline.lint = await captureLint(projectRoot, lintCmd, timeout);
      logger.info('Lint baseline captured', {
        success: baseline.lint.success,
        errors: baseline.lint.errorCount,
        warnings: baseline.lint.warningCount,
      });
    }
  }

  return baseline;
}

/**
 * Save baseline to file
 */
export function saveBaseline(projectRoot: string, baseline: Baseline): void {
  const filePath = join(projectRoot, BASELINE_FILE);
  writeFileSync(filePath, JSON.stringify(baseline, null, 2), 'utf-8');
  logger.info(`Saved baseline to ${BASELINE_FILE}`);
}

/**
 * Load baseline from file
 */
export function loadBaseline(projectRoot: string): Baseline | null {
  const filePath = join(projectRoot, BASELINE_FILE);
  if (!existsSync(filePath)) {
    return null;
  }

  try {
    const content = readFileSync(filePath, 'utf-8');
    return JSON.parse(content) as Baseline;
  } catch (error) {
    logger.warn('Failed to load baseline', { error });
    return null;
  }
}

/**
 * Check if baseline exists for a run
 */
export function hasBaseline(projectRoot: string, runId?: string): boolean {
  const baseline = loadBaseline(projectRoot);
  if (!baseline) return false;
  if (runId && baseline.runId !== runId) return false;
  return true;
}
