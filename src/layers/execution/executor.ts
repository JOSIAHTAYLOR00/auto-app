/**
 * Command Executor
 * Runs build, test, and other commands with output capture
 */

import { spawn } from 'node:child_process';
import { componentLogger, type Logger } from '../../core/logger.js';
import { CommandFailedError, CommandTimeoutError } from '../../core/errors.js';
import { processManager } from '../../utils/process-manager.js';
import type {
  Command,
  ExecutionResult,
  BuildResult,
  TestResult,
  ExecutorOptions,
  BuildError,
  TestCase,
} from './types.js';

const DEFAULT_TIMEOUT = 120000; // 2 minutes
const DEFAULT_MAX_OUTPUT = 1024 * 1024; // 1MB

export class Executor {
  private readonly logger: Logger;
  private readonly defaultTimeout: number;
  private readonly maxOutputSize: number;
  private readonly inheritEnv: boolean;

  constructor(options: ExecutorOptions = {}) {
    this.logger = componentLogger('executor');
    this.defaultTimeout = options.defaultTimeout ?? DEFAULT_TIMEOUT;
    this.maxOutputSize = options.maxOutputSize ?? DEFAULT_MAX_OUTPUT;
    this.inheritEnv = options.inheritEnv ?? true;
  }

  /**
   * Execute a command
   */
  async execute(command: Command): Promise<ExecutionResult> {
    const startTime = Date.now();
    const timeout = command.timeout ?? this.defaultTimeout;

    this.logger.debug('Executing command', {
      command: command.command,
      args: command.args,
      cwd: command.cwd,
      timeout,
    });

    // Wait for a process slot to be available
    await processManager.acquire();

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const env = {
        ...(this.inheritEnv ? process.env : {}),
        ...command.env,
      };

      const proc = spawn(command.command, command.args ?? [], {
        cwd: command.cwd,
        env,
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        // Use process group so we can kill entire tree on cleanup
        detached: process.platform !== 'win32',
      });

      // Register process for tracking and cleanup
      const cmdString = `${command.command} ${(command.args ?? []).join(' ')}`.trim();
      processManager.register(proc, cmdString);

      const timeoutId = setTimeout(() => {
        timedOut = true;
        proc.kill('SIGTERM');
        setTimeout(() => proc.kill('SIGKILL'), 5000);
      }, timeout);

      proc.stdout?.on('data', (data: Buffer) => {
        const chunk = data.toString();
        if (stdout.length < this.maxOutputSize) {
          stdout += chunk;
        }
      });

      proc.stderr?.on('data', (data: Buffer) => {
        const chunk = data.toString();
        if (stderr.length < this.maxOutputSize) {
          stderr += chunk;
        }
      });

      proc.on('close', (exitCode) => {
        clearTimeout(timeoutId);
        const duration = Date.now() - startTime;

        const result: ExecutionResult = {
          success: exitCode === 0 && !timedOut,
          exitCode: exitCode ?? 1,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          duration,
          timedOut,
          command: `${command.command} ${(command.args ?? []).join(' ')}`.trim(),
        };

        this.logger.debug('Command completed', {
          command: command.command,
          exitCode,
          duration,
          timedOut,
        });

        resolve(result);
      });

      proc.on('error', (error) => {
        clearTimeout(timeoutId);
        const duration = Date.now() - startTime;

        resolve({
          success: false,
          exitCode: 1,
          stdout: '',
          stderr: error.message,
          duration,
          timedOut: false,
          command: `${command.command} ${(command.args ?? []).join(' ')}`.trim(),
        });
      });
    });
  }

  /**
   * Run a build command
   */
  async build(buildCommand: string, cwd: string, options?: Partial<Command>): Promise<BuildResult> {
    const parts = buildCommand.split(' ');
    const command: Command = {
      command: parts[0]!,
      args: parts.slice(1),
      cwd,
      timeout: options?.timeout ?? this.defaultTimeout,
      ...options,
    };

    const result = await this.execute(command);

    // Parse build output for errors/warnings
    const { errors, warnings } = this.parseBuildOutput(result.stdout + result.stderr);

    return {
      ...result,
      type: 'build',
      warnings,
      errors,
    };
  }

  /**
   * Run tests
   */
  async test(testCommand: string, cwd: string, options?: Partial<Command>): Promise<TestResult> {
    const parts = testCommand.split(' ');
    const command: Command = {
      command: parts[0]!,
      args: parts.slice(1),
      cwd,
      timeout: options?.timeout ?? this.defaultTimeout * 2, // Tests often take longer
      env: {
        ...options?.env,
        CI: 'true', // Many test runners behave better in CI mode
        FORCE_COLOR: '0', // Disable colors for easier parsing
      },
      ...options,
    };

    const result = await this.execute(command);

    // Parse test output
    const testInfo = this.parseTestOutput(result.stdout + result.stderr, result.success);

    return {
      ...result,
      type: 'test',
      ...testInfo,
    };
  }

  /**
   * Run a generic npm/yarn/pnpm script
   */
  async runScript(
    script: string,
    cwd: string,
    packageManager: 'npm' | 'yarn' | 'pnpm' = 'npm'
  ): Promise<ExecutionResult> {
    return this.execute({
      command: packageManager,
      args: ['run', script],
      cwd,
    });
  }

  /**
   * Install dependencies
   */
  async install(
    cwd: string,
    packageManager: 'npm' | 'yarn' | 'pnpm' = 'npm'
  ): Promise<ExecutionResult> {
    const commands: Record<string, string[]> = {
      npm: ['npm', 'ci'],
      yarn: ['yarn', 'install', '--frozen-lockfile'],
      pnpm: ['pnpm', 'install', '--frozen-lockfile'],
    };

    const [cmd, ...args] = commands[packageManager]!;
    return this.execute({
      command: cmd!,
      args,
      cwd,
      timeout: this.defaultTimeout * 3, // Installs can be slow
    });
  }

  private parseBuildOutput(output: string): { errors: BuildError[]; warnings: string[] } {
    const errors: BuildError[] = [];
    const warnings: string[] = [];

    const lines = output.split('\n');

    for (const line of lines) {
      // TypeScript errors: path(line,col): error TS####: message
      const tsMatch = line.match(/^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+TS\d+:\s*(.+)/);
      if (tsMatch) {
        const [, file, lineNum, col, severity, message] = tsMatch;
        if (severity === 'error') {
          errors.push({
            file,
            line: parseInt(lineNum!, 10),
            column: parseInt(col!, 10),
            message: message!,
            severity: 'error',
          });
        } else {
          warnings.push(`${file}:${lineNum} - ${message}`);
        }
        continue;
      }

      // ESLint/general errors: path:line:col: error/warning message
      const eslintMatch = line.match(/^(.+?):(\d+):(\d+):\s*(error|warning)\s+(.+)/i);
      if (eslintMatch) {
        const [, file, lineNum, col, severity, message] = eslintMatch;
        if (severity?.toLowerCase() === 'error') {
          errors.push({
            file,
            line: parseInt(lineNum!, 10),
            column: parseInt(col!, 10),
            message: message!,
            severity: 'error',
          });
        } else {
          warnings.push(`${file}:${lineNum} - ${message}`);
        }
      }
    }

    return { errors, warnings };
  }

  private parseTestOutput(
    output: string,
    success: boolean
  ): { total: number; passed: number; failed: number; skipped: number; tests: TestCase[] } {
    const tests: TestCase[] = [];
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    // Try to parse Jest/Vitest output
    // Pattern: Tests: X passed, Y failed, Z total
    const summaryMatch = output.match(
      /Tests?:\s*(\d+)\s*passed(?:,\s*(\d+)\s*failed)?(?:,\s*(\d+)\s*skipped)?(?:,\s*(\d+)\s*total)?/i
    );

    if (summaryMatch) {
      passed = parseInt(summaryMatch[1]!, 10);
      failed = parseInt(summaryMatch[2] || '0', 10);
      skipped = parseInt(summaryMatch[3] || '0', 10);
      total = parseInt(summaryMatch[4] || String(passed + failed + skipped), 10);
    } else {
      // Fallback: count checkmarks and x marks
      const passedMatches = output.match(/[✓✔]/g);
      const failedMatches = output.match(/[✗✘×]/g);

      passed = passedMatches?.length ?? 0;
      failed = failedMatches?.length ?? 0;
      total = passed + failed;

      // If we can't parse anything but tests succeeded, assume at least 1 passed
      if (total === 0 && success) {
        passed = 1;
        total = 1;
      }
    }

    // Try to extract individual test results
    const lines = output.split('\n');
    for (const line of lines) {
      // Jest/Vitest: ✓ test name (Xms)
      const passMatch = line.match(/[✓✔]\s+(.+?)(?:\s+\((\d+)\s*m?s\))?$/);
      if (passMatch) {
        tests.push({
          name: passMatch[1]!.trim(),
          status: 'passed',
          duration: passMatch[2] ? parseInt(passMatch[2], 10) : undefined,
        });
        continue;
      }

      // Jest/Vitest: ✗ test name
      const failMatch = line.match(/[✗✘×]\s+(.+)/);
      if (failMatch) {
        tests.push({
          name: failMatch[1]!.trim(),
          status: 'failed',
        });
      }
    }

    return { total, passed, failed, skipped, tests };
  }
}

/**
 * Factory function
 */
export function createExecutor(options?: ExecutorOptions): Executor {
  return new Executor(options);
}
