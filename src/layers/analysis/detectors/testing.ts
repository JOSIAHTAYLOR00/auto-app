/**
 * Testing Pattern Detector
 * Detects test framework, conventions, and patterns
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { TestingPatterns, TestExample, DetectionResult, FileSample } from '../types.js';

interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const TEST_FRAMEWORKS = [
  { name: 'Vitest', deps: ['vitest'], configFiles: ['vitest.config.ts', 'vitest.config.js', 'vite.config.ts'] },
  { name: 'Jest', deps: ['jest', '@jest/core'], configFiles: ['jest.config.js', 'jest.config.ts', 'jest.config.json'] },
  { name: 'Mocha', deps: ['mocha'], configFiles: ['.mocharc.js', '.mocharc.json', 'mocha.opts'] },
  { name: 'AVA', deps: ['ava'], configFiles: ['ava.config.js'] },
  { name: 'Tap', deps: ['tap'], configFiles: [] },
  { name: 'Node Test Runner', deps: [], configFiles: [] }, // Built into Node 18+
];

const E2E_FRAMEWORKS = [
  { name: 'Playwright', deps: ['@playwright/test', 'playwright'], configFiles: ['playwright.config.ts', 'playwright.config.js'] },
  { name: 'Cypress', deps: ['cypress'], configFiles: ['cypress.config.ts', 'cypress.config.js', 'cypress.json'] },
  { name: 'Puppeteer', deps: ['puppeteer'], configFiles: [] },
  { name: 'TestCafe', deps: ['testcafe'], configFiles: ['.testcaferc.json'] },
];

/**
 * Detect testing patterns
 */
export async function detectTesting(
  projectRoot: string,
  fileSamples: FileSample[]
): Promise<DetectionResult<TestingPatterns>> {
  const packageJsonPath = join(projectRoot, 'package.json');
  let pkg: PackageJson = {};
  let allDeps: Record<string, string> = {};

  if (existsSync(packageJsonPath)) {
    try {
      const content = readFileSync(packageJsonPath, 'utf-8');
      pkg = JSON.parse(content);
      allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
      };
    } catch {
      // Ignore parse errors
    }
  }

  // Detect unit/integration test framework
  let testFramework: { name: string; version?: string } | null = null;
  for (const framework of TEST_FRAMEWORKS) {
    for (const dep of framework.deps) {
      if (dep in allDeps) {
        testFramework = {
          name: framework.name,
          version: allDeps[dep]?.replace(/[\^~]/, ''),
        };
        break;
      }
    }
    if (testFramework) break;

    // Check config files
    for (const configFile of framework.configFiles) {
      if (existsSync(join(projectRoot, configFile))) {
        testFramework = { name: framework.name };
        break;
      }
    }
    if (testFramework) break;
  }

  // Detect E2E framework
  let e2eFramework: string | undefined;
  for (const framework of E2E_FRAMEWORKS) {
    for (const dep of framework.deps) {
      if (dep in allDeps) {
        e2eFramework = framework.name;
        break;
      }
    }
    if (e2eFramework) break;

    for (const configFile of framework.configFiles) {
      if (existsSync(join(projectRoot, configFile))) {
        e2eFramework = framework.name;
        break;
      }
    }
    if (e2eFramework) break;
  }

  // Find test directory and file patterns
  const { testDir, testFilePattern } = findTestLocation(projectRoot);

  // Detect conventions from code samples
  const conventions = detectTestConventions(fileSamples, testFramework?.name);

  // Extract examples
  const examples = extractTestExamples(fileSamples, testFramework?.name);

  return {
    success: true,
    data: {
      framework: testFramework?.name,
      frameworkVersion: testFramework?.version,
      e2eFramework,
      testDir,
      testFilePattern,
      conventions,
      examples,
    },
    confidence: testFramework ? 'high' : 'medium',
    source: testFramework ? 'package.json' : 'file analysis',
  };
}

/**
 * Find test directory and file patterns
 */
function findTestLocation(projectRoot: string): { testDir?: string; testFilePattern?: string } {
  const testDirs = ['tests', 'test', '__tests__', 'spec', 'e2e', 'src/__tests__'];
  let testDir: string | undefined;

  for (const dir of testDirs) {
    const fullPath = join(projectRoot, dir);
    if (existsSync(fullPath) && statSync(fullPath).isDirectory()) {
      testDir = dir;
      break;
    }
  }

  // Detect file pattern by checking for colocated tests
  const hasColocatedTests = checkForColocatedTests(projectRoot);
  let testFilePattern: string | undefined;

  if (hasColocatedTests) {
    testFilePattern = '*.test.ts(x) or *.spec.ts(x) colocated with source';
  } else if (testDir) {
    testFilePattern = `${testDir}/**/*.test.ts(x)`;
  }

  return { testDir, testFilePattern };
}

/**
 * Check if tests are colocated with source files
 */
function checkForColocatedTests(projectRoot: string): boolean {
  const srcDirs = ['src', 'app', 'lib'];

  for (const dir of srcDirs) {
    const fullPath = join(projectRoot, dir);
    if (!existsSync(fullPath)) continue;

    try {
      const files = readdirSync(fullPath, { recursive: true }) as string[];
      const hasTestFiles = files.some((f) => /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(f.toString()));
      if (hasTestFiles) return true;
    } catch {
      // Skip directories we can't read
    }
  }

  return false;
}

/**
 * Detect test conventions from code samples
 */
function detectTestConventions(
  fileSamples: FileSample[],
  framework?: string
): string[] {
  const conventions: string[] = [];
  const testSamples = fileSamples.filter((f) =>
    /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(f.path)
  );

  if (testSamples.length === 0) {
    return conventions;
  }

  // Check for common patterns
  let usesDescribe = false;
  let usesIt = false;
  let usesTest = false;
  let usesBDD = false;
  let usesExpect = false;
  let usesAssert = false;
  let usesMocks = false;
  let usesBeforeEach = false;

  for (const sample of testSamples) {
    const content = sample.content;

    if (/describe\s*\(/.test(content)) usesDescribe = true;
    if (/\bit\s*\(/.test(content)) usesIt = true;
    if (/\btest\s*\(/.test(content)) usesTest = true;
    if (/should|when|given/i.test(content)) usesBDD = true;
    if (/expect\s*\(/.test(content)) usesExpect = true;
    if (/assert\s*[\.(]/.test(content)) usesAssert = true;
    if (/mock|spy|stub|jest\.fn|vi\.fn/i.test(content)) usesMocks = true;
    if (/beforeEach|beforeAll|afterEach|afterAll/.test(content)) usesBeforeEach = true;
  }

  if (usesDescribe) {
    conventions.push('Use describe() to group related tests');
  }
  if (usesIt) {
    conventions.push('Use it() for test cases');
  } else if (usesTest) {
    conventions.push('Use test() for test cases');
  }
  if (usesBDD) {
    conventions.push('BDD-style test descriptions (should, when, given)');
  }
  if (usesExpect) {
    conventions.push('Use expect() for assertions');
  }
  if (usesMocks) {
    conventions.push('Use mocks/spies for external dependencies');
  }
  if (usesBeforeEach) {
    conventions.push('Use setup/teardown hooks (beforeEach, afterEach)');
  }

  return conventions;
}

/**
 * Extract test examples from code samples
 */
function extractTestExamples(
  fileSamples: FileSample[],
  framework?: string
): TestExample[] {
  const examples: TestExample[] = [];
  const testSamples = fileSamples.filter((f) =>
    /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(f.path)
  );

  for (const sample of testSamples.slice(0, 3)) {
    const content = sample.content;

    // Try to extract a single test
    const testMatch = content.match(
      /(?:it|test)\s*\(\s*['"]([^'"]+)['"]\s*,\s*(?:async\s*)?\(\s*\)\s*=>\s*\{[^}]+\}/
    );

    if (testMatch) {
      examples.push({
        description: `Test: ${testMatch[1]}`,
        code: testMatch[0],
      });
    }

    // Try to extract a describe block
    const describeMatch = content.match(
      /describe\s*\(\s*['"]([^'"]+)['"]\s*,\s*\(\s*\)\s*=>\s*\{[\s\S]{0,200}/
    );

    if (describeMatch && examples.length < 2) {
      let code = describeMatch[0];
      if (code.length > 150) {
        code = code.slice(0, 150) + '\n    // ...\n  });';
      }
      examples.push({
        description: `Test suite: ${describeMatch[1]}`,
        code,
      });
    }

    if (examples.length >= 2) break;
  }

  // Add framework-specific default if no examples found
  if (examples.length === 0) {
    if (framework === 'Vitest') {
      examples.push({
        description: 'Vitest test pattern',
        code: `import { describe, it, expect } from 'vitest';

describe('feature', () => {
  it('should work correctly', () => {
    expect(true).toBe(true);
  });
});`,
      });
    } else if (framework === 'Jest') {
      examples.push({
        description: 'Jest test pattern',
        code: `describe('feature', () => {
  it('should work correctly', () => {
    expect(true).toBe(true);
  });
});`,
      });
    }
  }

  return examples;
}
