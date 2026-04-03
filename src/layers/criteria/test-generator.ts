/**
 * Test Generator
 * Creates automated tests for acceptance criteria
 */

import { randomUUID } from 'node:crypto';
import { writeFileSync, existsSync, mkdirSync, unlinkSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import type { LLMClient } from '../../llm/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { Goal } from '../goal/types.js';
import type { Criterion, GeneratedTest } from './types.js';

const TEST_SYSTEM_PROMPT = `You are an expert test engineer writing automated tests.

IMPORTANT RULES:
1. Write focused tests that verify ONE specific criterion
2. Use clear, descriptive test names
3. Tests should be deterministic (not flaky)
4. Include meaningful assertions with good error messages
5. Follow the project's existing test patterns if provided
6. Handle async operations correctly`;

const TEST_GENERATION_PROMPT = `## Criterion to Test
{{criterionDescription}}

## Goal Context
{{goalSummary}}

## Test Framework
{{testFramework}}

## Existing Test Example (follow this pattern)
{{existingTestExample}}

## Project Structure
{{projectStructure}}

## Task
Write a test that verifies this criterion is met.

The test should:
1. FAIL on the current codebase (before changes are made)
2. PASS after the changes are correctly implemented
3. Be specific to this criterion

Respond with:
{
  "testFile": "relative/path/to/test.test.ts",
  "testCode": "// Full test file content",
  "imports": ["list of imports needed"],
  "explanation": "What this test verifies"
}`;

export interface TestGeneratorOptions {
  logger?: Logger;
  testDir?: string;
  testFramework?: 'vitest' | 'jest' | 'playwright' | 'auto';
}

export class TestGenerator {
  private readonly llm: LLMClient;
  private readonly logger: Logger;
  private readonly testDir: string;
  private readonly testFramework: string;

  constructor(llm: LLMClient, options: TestGeneratorOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('test-generator');
    this.testDir = options.testDir ?? 'tests';
    this.testFramework = options.testFramework ?? 'auto';
  }

  /**
   * Generate tests for all testable criteria
   */
  async generateTests(
    criteria: Criterion[],
    goal: Goal,
    projectRoot: string
  ): Promise<GeneratedTest[]> {
    const tests: GeneratedTest[] = [];
    const testFramework = await this.detectTestFramework(projectRoot);
    const existingExample = await this.findExistingTestExample(projectRoot);
    const projectStructure = await this.getProjectStructure(projectRoot);

    for (const criterion of criteria) {
      // Skip quality criteria - they use LLM-as-judge
      if (criterion.type === 'quality') {
        this.logger.debug('Skipping quality criterion (uses LLM judge)', {
          criterionId: criterion.id,
        });
        continue;
      }

      try {
        const test = await this.generateTest(
          criterion,
          goal,
          testFramework,
          existingExample,
          projectStructure,
          projectRoot
        );
        tests.push(test);
      } catch (error) {
        this.logger.warn('Failed to generate test for criterion', {
          criterionId: criterion.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return tests;
  }

  /**
   * Generate a test for a single criterion
   */
  private async generateTest(
    criterion: Criterion,
    goal: Goal,
    testFramework: string,
    existingExample: string,
    projectStructure: string,
    projectRoot: string
  ): Promise<GeneratedTest> {
    this.logger.info('Generating test for criterion', {
      criterionId: criterion.id,
      description: criterion.description.slice(0, 50),
    });

    const prompt = TEST_GENERATION_PROMPT
      .replace('{{criterionDescription}}', criterion.description)
      .replace('{{goalSummary}}', goal.summary)
      .replace('{{testFramework}}', testFramework)
      .replace('{{existingTestExample}}', existingExample || 'No example provided')
      .replace('{{projectStructure}}', projectStructure);

    const response = await this.llm.ask(prompt, TEST_SYSTEM_PROMPT);
    const parsed = this.parseTestResponse(response);

    const testFile = parsed.testFile || `tests/asef-criteria-${criterion.id.slice(0, 8)}.test.ts`;

    return {
      criterionId: criterion.id,
      testCode: parsed.testCode,
      testFile,
      language: 'typescript',
      framework: testFramework,
      verified: false,
    };
  }

  /**
   * Write generated tests to disk
   */
  async writeTests(tests: GeneratedTest[], projectRoot: string): Promise<void> {
    for (const test of tests) {
      const fullPath = resolve(projectRoot, test.testFile);
      const dir = dirname(fullPath);

      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }

      writeFileSync(fullPath, test.testCode, 'utf-8');
      this.logger.info('Wrote test file', { path: test.testFile });
    }
  }

  /**
   * Verify tests run correctly (should fail on baseline)
   */
  async verifyTests(
    tests: GeneratedTest[],
    projectRoot: string,
    testCommand: string
  ): Promise<GeneratedTest[]> {
    const verified: GeneratedTest[] = [];

    for (const test of tests) {
      try {
        // Write the test temporarily
        const fullPath = resolve(projectRoot, test.testFile);
        const dir = dirname(fullPath);

        if (!existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
        }

        writeFileSync(fullPath, test.testCode, 'utf-8');

        // Run the test
        const result = await this.runTest(testCommand, projectRoot, test.testFile);

        test.verified = true;
        test.verificationResult = {
          ranSuccessfully: true,
          passesOnBaseline: result.passed,
          error: result.error,
        };

        // If test passes on baseline, warn - it might not be testing new functionality
        if (result.passed) {
          this.logger.warn('Test passes on baseline - may not test new functionality', {
            testFile: test.testFile,
          });
        }

        verified.push(test);
      } catch (error) {
        this.logger.warn('Test verification failed', {
          testFile: test.testFile,
          error: error instanceof Error ? error.message : String(error),
        });

        test.verified = true;
        test.verificationResult = {
          ranSuccessfully: false,
          passesOnBaseline: false,
          error: error instanceof Error ? error.message : String(error),
        };
        verified.push(test);
      }
    }

    return verified;
  }

  /**
   * Clean up generated test files
   */
  async cleanupTests(tests: GeneratedTest[], projectRoot: string): Promise<void> {
    for (const test of tests) {
      const fullPath = resolve(projectRoot, test.testFile);
      if (existsSync(fullPath)) {
        try {
          unlinkSync(fullPath);
          this.logger.debug('Removed test file', { path: test.testFile });
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }

  private async runTest(
    testCommand: string,
    projectRoot: string,
    testFile: string
  ): Promise<{ passed: boolean; error?: string }> {
    return new Promise((resolve) => {
      // Modify command to run specific test file
      const cmd = `${testCommand} ${testFile}`;
      const [command, ...args] = cmd.split(' ');

      const proc = spawn(command!, args, {
        cwd: projectRoot,
        shell: true,
        timeout: 60000,
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        resolve({
          passed: code === 0,
          error: code !== 0 ? stderr || stdout : undefined,
        });
      });

      proc.on('error', (error) => {
        resolve({
          passed: false,
          error: error.message,
        });
      });
    });
  }

  private parseTestResponse(response: string): {
    testFile: string;
    testCode: string;
    explanation?: string;
  } {
    // Try to parse JSON
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          testFile: parsed.testFile || '',
          testCode: parsed.testCode || '',
          explanation: parsed.explanation,
        };
      } catch {
        // Fall through to code block extraction
      }
    }

    // Try to extract from code blocks
    const codeMatch = response.match(/```(?:typescript|javascript|ts|js)?\s*\n([\s\S]*?)```/);
    if (codeMatch) {
      return {
        testFile: '',
        testCode: codeMatch[1].trim(),
      };
    }

    throw new Error('Could not parse test from response');
  }

  private async detectTestFramework(projectRoot: string): Promise<string> {
    if (this.testFramework !== 'auto') {
      return this.testFramework;
    }

    const packageJsonPath = resolve(projectRoot, 'package.json');
    if (existsSync(packageJsonPath)) {
      try {
        const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };

        if (deps.vitest) return 'vitest';
        if (deps.jest) return 'jest';
        if (deps.playwright || deps['@playwright/test']) return 'playwright';
      } catch {
        // Fall through
      }
    }

    return 'vitest'; // Default
  }

  private async findExistingTestExample(projectRoot: string): Promise<string> {
    const testPatterns = [
      'tests/**/*.test.ts',
      'test/**/*.test.ts',
      'src/**/*.test.ts',
      '__tests__/**/*.ts',
    ];

    for (const pattern of testPatterns) {
      const testDir = resolve(projectRoot, pattern.split('/')[0]!);
      if (existsSync(testDir)) {
        // Find first test file
        const glob = await import('glob');
        const files = await glob.glob(pattern, { cwd: projectRoot });
        if (files.length > 0) {
          const content = readFileSync(resolve(projectRoot, files[0]!), 'utf-8');
          // Return first 100 lines as example
          return content.split('\n').slice(0, 100).join('\n');
        }
      }
    }

    return '';
  }

  private async getProjectStructure(projectRoot: string): Promise<string> {
    const important = ['src', 'app', 'pages', 'components', 'lib', 'utils'];
    const structure: string[] = [];

    for (const dir of important) {
      const fullPath = resolve(projectRoot, dir);
      if (existsSync(fullPath)) {
        structure.push(`${dir}/`);
      }
    }

    return structure.join('\n') || 'Unknown structure';
  }
}

/**
 * Factory function
 */
export function createTestGenerator(
  llm: LLMClient,
  options?: TestGeneratorOptions
): TestGenerator {
  return new TestGenerator(llm, options);
}
