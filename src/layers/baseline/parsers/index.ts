/**
 * Test Output Parsers
 * Framework-specific parsers for test results
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestResult } from '../types.js';

export type TestFramework = 'vitest' | 'jest' | 'playwright' | 'mocha' | 'unknown';

export interface ParsedTestOutput {
  framework: TestFramework;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  passingTests: string[];
  failingTests: string[];
  results?: TestResult[];
}

/**
 * Detect test framework from project files
 */
export function detectTestFramework(projectRoot: string): TestFramework {
  const pkgPath = join(projectRoot, 'package.json');

  if (!existsSync(pkgPath)) {
    return 'unknown';
  }

  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
    const deps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };

    if (deps['vitest']) return 'vitest';
    if (deps['jest']) return 'jest';
    if (deps['@playwright/test']) return 'playwright';
    if (deps['mocha']) return 'mocha';

    // Check for config files
    if (existsSync(join(projectRoot, 'vitest.config.ts')) || existsSync(join(projectRoot, 'vitest.config.js'))) {
      return 'vitest';
    }
    if (existsSync(join(projectRoot, 'jest.config.ts')) || existsSync(join(projectRoot, 'jest.config.js'))) {
      return 'jest';
    }
    if (existsSync(join(projectRoot, 'playwright.config.ts')) || existsSync(join(projectRoot, 'playwright.config.js'))) {
      return 'playwright';
    }

    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Parse test output from various frameworks
 */
export function parseTestOutput(
  framework: TestFramework,
  stdout: string,
  stderr: string,
  jsonOutputFile?: string
): ParsedTestOutput | null {
  // Try to read JSON output file if available
  if (jsonOutputFile && existsSync(jsonOutputFile)) {
    try {
      const jsonContent = readFileSync(jsonOutputFile, 'utf-8');
      const jsonData = JSON.parse(jsonContent);

      if (framework === 'vitest') {
        return parseVitestJson(jsonData);
      } else if (framework === 'jest') {
        return parseJestJson(jsonData);
      }
    } catch {
      // Fall back to stdout parsing
    }
  }

  // Parse from stdout/stderr
  const output = stdout + '\n' + stderr;

  switch (framework) {
    case 'vitest':
      return parseVitestOutput(output);
    case 'jest':
      return parseJestOutput(output);
    case 'playwright':
      return parsePlaywrightOutput(output);
    case 'mocha':
      return parseMochaOutput(output);
    default:
      return parseGenericOutput(output);
  }
}

/**
 * Parse Vitest JSON output
 */
function parseVitestJson(data: any): ParsedTestOutput {
  const results: TestResult[] = [];
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  let passed = 0;
  let failed = 0;
  let skipped = 0;

  // Vitest JSON format has testResults array
  const testResults = data.testResults || [];

  for (const file of testResults) {
    const assertions = file.assertionResults || [];

    for (const test of assertions) {
      const testId = `${file.name}::${test.fullName || test.title}`;
      const status = test.status === 'passed' ? 'passed' :
                     test.status === 'failed' ? 'failed' :
                     test.status === 'skipped' ? 'skipped' : 'pending';

      results.push({
        name: test.fullName || test.title,
        file: file.name,
        status,
        duration: test.duration,
        error: test.failureMessages?.join('\n'),
      });

      if (status === 'passed') {
        passed++;
        passingTests.push(testId);
      } else if (status === 'failed') {
        failed++;
        failingTests.push(testId);
      } else {
        skipped++;
      }
    }
  }

  return {
    framework: 'vitest',
    total: passed + failed + skipped,
    passed,
    failed,
    skipped,
    passingTests,
    failingTests,
    results,
  };
}

/**
 * Parse Jest JSON output
 */
function parseJestJson(data: any): ParsedTestOutput {
  const results: TestResult[] = [];
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  let passed = 0;
  let failed = 0;
  let skipped = 0;

  const testResults = data.testResults || [];

  for (const file of testResults) {
    const assertions = file.assertionResults || [];

    for (const test of assertions) {
      const testId = `${file.name}::${test.fullName || test.title}`;
      const status = test.status === 'passed' ? 'passed' :
                     test.status === 'failed' ? 'failed' :
                     test.status === 'skipped' || test.status === 'pending' ? 'skipped' : 'pending';

      results.push({
        name: test.fullName || test.title,
        file: file.name,
        status,
        duration: test.duration,
        error: test.failureMessages?.join('\n'),
      });

      if (status === 'passed') {
        passed++;
        passingTests.push(testId);
      } else if (status === 'failed') {
        failed++;
        failingTests.push(testId);
      } else {
        skipped++;
      }
    }
  }

  return {
    framework: 'jest',
    total: data.numTotalTests || (passed + failed + skipped),
    passed: data.numPassedTests || passed,
    failed: data.numFailedTests || failed,
    skipped: data.numPendingTests || skipped,
    passingTests,
    failingTests,
    results,
  };
}

/**
 * Parse Vitest console output (fallback)
 */
function parseVitestOutput(output: string): ParsedTestOutput | null {
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  // Extract test names from output
  // Vitest shows: ✓ test name (Xms)
  // or: × test name
  const passedMatches = output.matchAll(/[✓✔]\s+(.+?)(?:\s+\(\d+m?s\))?$/gm);
  for (const match of passedMatches) {
    passingTests.push(match[1].trim());
  }

  const failedMatches = output.matchAll(/[×✗]\s+(.+?)(?:\s+\(\d+m?s\))?$/gm);
  for (const match of failedMatches) {
    failingTests.push(match[1].trim());
  }

  // Try to extract counts
  const countsMatch = output.match(/Tests?\s+(\d+)\s*passed.*?(\d+)\s*failed/i) ||
                      output.match(/(\d+)\s*passed.*?(\d+)\s*failed/i);

  if (countsMatch) {
    return {
      framework: 'vitest',
      total: parseInt(countsMatch[1], 10) + parseInt(countsMatch[2], 10),
      passed: parseInt(countsMatch[1], 10),
      failed: parseInt(countsMatch[2], 10),
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  if (passingTests.length > 0 || failingTests.length > 0) {
    return {
      framework: 'vitest',
      total: passingTests.length + failingTests.length,
      passed: passingTests.length,
      failed: failingTests.length,
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  return null;
}

/**
 * Parse Jest console output (fallback)
 */
function parseJestOutput(output: string): ParsedTestOutput | null {
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  // Jest shows: ✓ test name (Xms)
  const passedMatches = output.matchAll(/[✓✔]\s+(.+?)(?:\s+\(\d+\s*m?s\))?$/gm);
  for (const match of passedMatches) {
    passingTests.push(match[1].trim());
  }

  const failedMatches = output.matchAll(/[×✗]\s+(.+?)(?:\s+\(\d+\s*m?s\))?$/gm);
  for (const match of failedMatches) {
    failingTests.push(match[1].trim());
  }

  // Jest summary: Tests: X passed, Y failed, Z total
  const summaryMatch = output.match(/Tests:\s*(\d+)\s*passed,\s*(\d+)\s*failed,\s*(\d+)\s*total/i);
  if (summaryMatch) {
    return {
      framework: 'jest',
      total: parseInt(summaryMatch[3], 10),
      passed: parseInt(summaryMatch[1], 10),
      failed: parseInt(summaryMatch[2], 10),
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  if (passingTests.length > 0 || failingTests.length > 0) {
    return {
      framework: 'jest',
      total: passingTests.length + failingTests.length,
      passed: passingTests.length,
      failed: failingTests.length,
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  return null;
}

/**
 * Parse Playwright console output
 */
function parsePlaywrightOutput(output: string): ParsedTestOutput | null {
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  // Playwright shows: ✓ [browser] › file.spec.ts:line › test name
  const passedMatches = output.matchAll(/[✓✔]\s*(?:\[\w+\]\s*›\s*)?([^›]+›\s*.+?)(?:\s+\(\d+m?s\))?$/gm);
  for (const match of passedMatches) {
    passingTests.push(match[1].trim());
  }

  const failedMatches = output.matchAll(/[×✗]\s*(?:\[\w+\]\s*›\s*)?([^›]+›\s*.+?)(?:\s+\(\d+m?s\))?$/gm);
  for (const match of failedMatches) {
    failingTests.push(match[1].trim());
  }

  // Playwright summary: X passed, Y failed
  const summaryMatch = output.match(/(\d+)\s*passed.*?(\d+)\s*failed/i);
  if (summaryMatch) {
    return {
      framework: 'playwright',
      total: parseInt(summaryMatch[1], 10) + parseInt(summaryMatch[2], 10),
      passed: parseInt(summaryMatch[1], 10),
      failed: parseInt(summaryMatch[2], 10),
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  // Just passed
  const passedOnlyMatch = output.match(/(\d+)\s*passed/i);
  if (passedOnlyMatch && !output.includes('failed')) {
    return {
      framework: 'playwright',
      total: parseInt(passedOnlyMatch[1], 10),
      passed: parseInt(passedOnlyMatch[1], 10),
      failed: 0,
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  return null;
}

/**
 * Parse Mocha console output
 */
function parseMochaOutput(output: string): ParsedTestOutput | null {
  const passingTests: string[] = [];
  const failingTests: string[] = [];

  // Mocha shows: ✓ test name
  const passedMatches = output.matchAll(/[✓✔]\s+(.+?)$/gm);
  for (const match of passedMatches) {
    passingTests.push(match[1].trim());
  }

  // Mocha summary: X passing, Y failing
  const summaryMatch = output.match(/(\d+)\s*passing.*?(\d+)\s*failing/i);
  if (summaryMatch) {
    return {
      framework: 'mocha',
      total: parseInt(summaryMatch[1], 10) + parseInt(summaryMatch[2], 10),
      passed: parseInt(summaryMatch[1], 10),
      failed: parseInt(summaryMatch[2], 10),
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  // Just passing
  const passingMatch = output.match(/(\d+)\s*passing/i);
  if (passingMatch) {
    return {
      framework: 'mocha',
      total: parseInt(passingMatch[1], 10),
      passed: parseInt(passingMatch[1], 10),
      failed: 0,
      skipped: 0,
      passingTests,
      failingTests,
    };
  }

  return null;
}

/**
 * Generic test output parser (fallback)
 */
function parseGenericOutput(output: string): ParsedTestOutput | null {
  // Try common patterns
  const patterns = [
    // "X tests passed, Y failed"
    /(\d+)\s*tests?\s*passed.*?(\d+)\s*failed/i,
    // "passed: X, failed: Y"
    /passed:\s*(\d+).*?failed:\s*(\d+)/i,
    // "X passing, Y failing"
    /(\d+)\s*passing.*?(\d+)\s*failing/i,
  ];

  for (const pattern of patterns) {
    const match = output.match(pattern);
    if (match) {
      return {
        framework: 'unknown',
        total: parseInt(match[1], 10) + parseInt(match[2], 10),
        passed: parseInt(match[1], 10),
        failed: parseInt(match[2], 10),
        skipped: 0,
        passingTests: [],
        failingTests: [],
      };
    }
  }

  return null;
}
