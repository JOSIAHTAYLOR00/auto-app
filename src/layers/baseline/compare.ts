/**
 * Baseline Comparison
 * Compare current state to baseline and detect regressions
 */

import { componentLogger } from '../../core/logger.js';
import type {
  Baseline,
  BuildBaseline,
  TypecheckBaseline,
  TestBaseline,
  LintBaseline,
  Regression,
  RegressionReport,
  CaptureOptions,
} from './types.js';
import { captureBaseline } from './capture.js';

const logger = componentLogger('baseline-compare');

/**
 * Compare build states
 */
function compareBuild(
  baseline: BuildBaseline,
  current: BuildBaseline
): Regression[] {
  const regressions: Regression[] = [];

  // If build was passing and is now failing, that's a regression
  if (baseline.success && !current.success) {
    regressions.push({
      type: 'build',
      severity: 'error',
      description: 'Build was passing but is now failing',
      details: current.errors.slice(0, 5).join('\n'),
    });
  }

  return regressions;
}

/**
 * Compare typecheck states
 */
function compareTypecheck(
  baseline: TypecheckBaseline,
  current: TypecheckBaseline
): Regression[] {
  const regressions: Regression[] = [];

  // If typecheck was passing and is now failing
  if (baseline.success && !current.success) {
    // Find NEW errors (not in baseline)
    const baselineErrorKeys = new Set(
      baseline.errors.map((e) => `${e.file}:${e.line}:${e.code}`)
    );

    const newErrors = current.errors.filter(
      (e) => !baselineErrorKeys.has(`${e.file}:${e.line}:${e.code}`)
    );

    if (newErrors.length > 0) {
      regressions.push({
        type: 'typecheck',
        severity: 'error',
        description: `TypeScript check introduced ${newErrors.length} new error(s)`,
        details: newErrors
          .slice(0, 5)
          .map((e) => `${e.file}:${e.line} - ${e.code}: ${e.message}`)
          .join('\n'),
        newErrors,
      });
    }
  } else if (baseline.success && current.success) {
    // Both passing, but check for new errors that might be warnings
    // (TypeScript doesn't really have warnings, but just in case)
  }

  return regressions;
}

/**
 * Compare test states
 */
function compareTests(
  baseline: TestBaseline,
  current: TestBaseline
): Regression[] {
  const regressions: Regression[] = [];

  // Find tests that were passing but are now failing
  const baselinePassingSet = new Set(baseline.passingTests);
  const currentFailingSet = new Set(current.failingTests);

  const newlyFailing: string[] = [];

  for (const test of baselinePassingSet) {
    if (currentFailingSet.has(test)) {
      newlyFailing.push(test);
    }
  }

  // Also check by comparing results if available
  if (current.results && baseline.results) {
    const baselineResultMap = new Map(
      baseline.results.map((r) => [`${r.file}::${r.name}`, r])
    );

    for (const currentResult of current.results) {
      const key = `${currentResult.file}::${currentResult.name}`;
      const baselineResult = baselineResultMap.get(key);

      if (
        baselineResult &&
        baselineResult.status === 'passed' &&
        currentResult.status === 'failed'
      ) {
        if (!newlyFailing.includes(key)) {
          newlyFailing.push(key);
        }
      }
    }
  }

  if (newlyFailing.length > 0) {
    regressions.push({
      type: 'test',
      severity: 'error',
      description: `${newlyFailing.length} previously passing test(s) are now failing`,
      details: newlyFailing.slice(0, 10).join('\n'),
      affectedTests: newlyFailing,
    });
  }

  // Check for significant decrease in passing tests (might indicate test file was deleted/broken)
  if (baseline.passed > 0 && current.passed < baseline.passed * 0.5) {
    // More than 50% of tests disappeared
    const missingCount = baseline.passed - current.passed;
    regressions.push({
      type: 'test',
      severity: 'warning',
      description: `${missingCount} tests appear to be missing or not running`,
      details: `Baseline had ${baseline.passed} passing tests, now only ${current.passed}`,
    });
  }

  return regressions;
}

/**
 * Compare lint states
 */
function compareLint(
  baseline: LintBaseline,
  current: LintBaseline
): Regression[] {
  const regressions: Regression[] = [];

  // Check for increase in errors
  if (current.errorCount > baseline.errorCount) {
    const newErrors = current.errorCount - baseline.errorCount;
    regressions.push({
      type: 'lint',
      severity: 'error',
      description: `Lint errors increased by ${newErrors} (${baseline.errorCount} → ${current.errorCount})`,
    });
  }

  // Optionally warn about warning increases (less severe)
  if (current.warningCount > baseline.warningCount + 5) {
    // Allow small increase
    const newWarnings = current.warningCount - baseline.warningCount;
    regressions.push({
      type: 'lint',
      severity: 'warning',
      description: `Lint warnings increased by ${newWarnings} (${baseline.warningCount} → ${current.warningCount})`,
    });
  }

  return regressions;
}

/**
 * Generate human-readable summary of regressions
 */
function generateSummary(regressions: Regression[]): string {
  if (regressions.length === 0) {
    return 'No regressions detected. All previously working functionality still works.';
  }

  const lines: string[] = ['## Regressions Detected', ''];

  const errors = regressions.filter((r) => r.severity === 'error');
  const warnings = regressions.filter((r) => r.severity === 'warning');

  if (errors.length > 0) {
    lines.push(`### Critical Issues (${errors.length})`, '');
    for (const reg of errors) {
      lines.push(`- **[${reg.type.toUpperCase()}]** ${reg.description}`);
      if (reg.details) {
        lines.push('  ```');
        lines.push(`  ${reg.details.split('\n').join('\n  ')}`);
        lines.push('  ```');
      }
    }
    lines.push('');
  }

  if (warnings.length > 0) {
    lines.push(`### Warnings (${warnings.length})`, '');
    for (const reg of warnings) {
      lines.push(`- **[${reg.type.toUpperCase()}]** ${reg.description}`);
    }
    lines.push('');
  }

  lines.push('', '**These regressions must be fixed before the experiment can be accepted.**');

  return lines.join('\n');
}

/**
 * Compare current project state to baseline
 */
export async function compareToBaseline(
  projectRoot: string,
  baseline: Baseline,
  options: CaptureOptions = {}
): Promise<RegressionReport> {
  const startTime = Date.now();
  logger.info('Comparing current state to baseline...');

  // Capture current state using same options
  const current = await captureBaseline(projectRoot, baseline.runId, {
    ...options,
    build: baseline.build !== undefined,
    typecheck: baseline.typecheck !== undefined,
    tests: baseline.tests !== undefined,
    lint: baseline.lint !== undefined,
  });

  const regressions: Regression[] = [];

  // Compare each category
  if (baseline.build && current.build) {
    regressions.push(...compareBuild(baseline.build, current.build));
  }

  if (baseline.typecheck && current.typecheck) {
    regressions.push(...compareTypecheck(baseline.typecheck, current.typecheck));
  }

  if (baseline.tests && current.tests) {
    regressions.push(...compareTests(baseline.tests, current.tests));
  }

  if (baseline.lint && current.lint) {
    regressions.push(...compareLint(baseline.lint, current.lint));
  }

  const report: RegressionReport = {
    hasRegressions: regressions.length > 0,
    regressions,
    summary: generateSummary(regressions),
    currentState: {
      build: current.build,
      typecheck: current.typecheck,
      tests: current.tests,
      lint: current.lint,
    },
    duration: Date.now() - startTime,
  };

  if (report.hasRegressions) {
    logger.warn('Regressions detected', {
      count: regressions.length,
      types: [...new Set(regressions.map((r) => r.type))],
    });
  } else {
    logger.info('No regressions detected');
  }

  return report;
}

/**
 * Format regression report for LLM context
 */
export function formatRegressionReportForPrompt(report: RegressionReport): string {
  if (!report.hasRegressions) {
    return '## Regression Check: PASSED\n\nNo regressions detected. All previously working functionality still works.';
  }

  const lines: string[] = [
    '## Regression Check: FAILED',
    '',
    'The following regressions were introduced by recent changes:',
    '',
  ];

  for (const regression of report.regressions) {
    const icon = regression.severity === 'error' ? '❌' : '⚠️';
    lines.push(`${icon} **${regression.type.toUpperCase()}**: ${regression.description}`);

    if (regression.affectedTests && regression.affectedTests.length > 0) {
      lines.push('   Affected tests:');
      for (const test of regression.affectedTests.slice(0, 5)) {
        lines.push(`   - ${test}`);
      }
      if (regression.affectedTests.length > 5) {
        lines.push(`   - ... and ${regression.affectedTests.length - 5} more`);
      }
    }

    if (regression.newErrors && regression.newErrors.length > 0) {
      lines.push('   New TypeScript errors:');
      for (const err of regression.newErrors.slice(0, 3)) {
        lines.push(`   - ${err.file}:${err.line} - ${err.message}`);
      }
    }

    lines.push('');
  }

  lines.push('**You must fix these regressions. Do not break existing functionality.**');

  return lines.join('\n');
}
