/**
 * Evaluator
 * Scores experiment results against defined metrics
 */

import type { MetricResult, MetricDefinition } from '../../core/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { BuildResult, TestResult } from '../execution/types.js';
import type {
  EvaluationInput,
  EvaluationResult,
  EvaluatorConfig,
  BaselineComparison,
  Regression,
} from './types.js';

const DEFAULT_CONFIG: EvaluatorConfig = {
  minScore: 0.7,
  requireBuild: true,
  requireTests: true,
  allowRegressions: false,
  maxRegressionPercent: 5,
};

export class Evaluator {
  private readonly config: EvaluatorConfig;
  private readonly logger: Logger;

  constructor(config: Partial<EvaluatorConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.logger = componentLogger('evaluator');
  }

  /**
   * Evaluate an experiment's results
   */
  evaluate(input: EvaluationInput): EvaluationResult {
    this.logger.debug('Evaluating experiment', { experimentId: input.experimentId });

    const metrics: MetricResult[] = [];
    const reasons: string[] = [];
    let passed = true;

    // Check build
    if (this.config.requireBuild && input.build) {
      if (!input.build.success) {
        passed = false;
        reasons.push(`Build failed: exit code ${input.build.exitCode}`);
      }
    }

    // Evaluate each metric
    for (const metricDef of input.metrics) {
      const result = this.evaluateMetric(metricDef, input);
      metrics.push(result);

      if (result.score < this.config.minScore && metricDef.weight > 0.1) {
        reasons.push(`${result.name} score too low: ${(result.score * 100).toFixed(1)}%`);
      }
    }

    // Calculate weighted score
    const totalWeight = metrics.reduce((sum, m) => sum + (m.weight ?? 1), 0);
    const score = totalWeight > 0
      ? metrics.reduce((sum, m) => sum + m.score * (m.weight ?? 1), 0) / totalWeight
      : 0;

    // Compare with baseline
    let comparison: BaselineComparison | undefined;
    if (input.baseline) {
      comparison = this.compareWithBaseline(score, metrics, input.baseline);

      if (!this.config.allowRegressions && comparison.regressions.length > 0) {
        passed = false;
        for (const reg of comparison.regressions) {
          reasons.push(`Regression in ${reg.metric}: ${(reg.baselineValue * 100).toFixed(1)}% -> ${(reg.currentValue * 100).toFixed(1)}%`);
        }
      }
    }

    // Final pass check
    if (score < this.config.minScore) {
      passed = false;
      if (!reasons.some((r) => r.includes('score'))) {
        reasons.push(`Overall score ${(score * 100).toFixed(1)}% below minimum ${(this.config.minScore * 100).toFixed(1)}%`);
      }
    }

    if (passed && reasons.length === 0) {
      reasons.push('All criteria met');
    }

    const result: EvaluationResult = {
      experimentId: input.experimentId,
      goalId: input.goalId,
      score,
      passed,
      metrics,
      comparison,
      reasons,
      evaluatedAt: Date.now(),
    };

    this.logger.info('Evaluation complete', {
      experimentId: input.experimentId,
      score: score.toFixed(3),
      passed,
    });

    return result;
  }

  /**
   * Evaluate a single metric
   */
  private evaluateMetric(metric: MetricDefinition, input: EvaluationInput): MetricResult {
    switch (metric.type) {
      case 'tests':
        return this.evaluateTests(metric, input.test);

      case 'coverage':
        return this.evaluateCoverage(metric, input.test);

      case 'performance':
        return this.evaluatePerformance(metric, input);

      case 'bundle-size':
        return this.evaluateBundleSize(metric, input);

      default:
        return {
          name: metric.name,
          type: metric.type,
          score: 0.5,
          rawValue: 'unknown',
          weight: metric.weight,
        };
    }
  }

  /**
   * Evaluate test results
   */
  private evaluateTests(metric: MetricDefinition, test?: TestResult): MetricResult {
    if (!test) {
      return {
        name: metric.name,
        type: 'tests',
        score: 0,
        rawValue: 'no tests run',
        weight: metric.weight,
      };
    }

    // If tests didn't run successfully (process error), score is 0
    if (!test.success && test.total === 0) {
      return {
        name: metric.name,
        type: 'tests',
        score: 0,
        rawValue: 'tests failed to run',
        weight: metric.weight,
        details: { error: test.stderr.slice(0, 500) },
      };
    }

    // Calculate pass rate
    const passRate = test.total > 0 ? test.passed / test.total : 0;

    return {
      name: metric.name,
      type: 'tests',
      score: passRate,
      rawValue: `${test.passed}/${test.total} passed`,
      weight: metric.weight,
      details: {
        total: test.total,
        passed: test.passed,
        failed: test.failed,
        skipped: test.skipped,
      },
    };
  }

  /**
   * Evaluate code coverage
   */
  private evaluateCoverage(metric: MetricDefinition, test?: TestResult): MetricResult {
    if (!test?.coverage) {
      return {
        name: metric.name,
        type: 'coverage',
        score: 0,
        rawValue: 'no coverage data',
        weight: metric.weight,
      };
    }

    // Use line coverage as primary metric
    const coverage = test.coverage.lines.percentage / 100;

    return {
      name: metric.name,
      type: 'coverage',
      score: coverage,
      rawValue: `${test.coverage.lines.percentage.toFixed(1)}%`,
      weight: metric.weight,
      details: {
        lines: test.coverage.lines.percentage,
        statements: test.coverage.statements.percentage,
        functions: test.coverage.functions.percentage,
        branches: test.coverage.branches.percentage,
      },
    };
  }

  /**
   * Evaluate performance (placeholder - needs benchmark data)
   */
  private evaluatePerformance(metric: MetricDefinition, input: EvaluationInput): MetricResult {
    // For now, use test duration as a rough proxy
    const duration = input.test?.duration ?? 0;

    // Assume <30s is good, >120s is bad
    let score = 1;
    if (duration > 30000) {
      score = Math.max(0, 1 - (duration - 30000) / 90000);
    }

    return {
      name: metric.name,
      type: 'performance',
      score,
      rawValue: `${(duration / 1000).toFixed(1)}s`,
      weight: metric.weight,
      details: { durationMs: duration },
    };
  }

  /**
   * Evaluate bundle size (placeholder - needs build output analysis)
   */
  private evaluateBundleSize(metric: MetricDefinition, input: EvaluationInput): MetricResult {
    // Placeholder - would need to analyze build output
    return {
      name: metric.name,
      type: 'bundle-size',
      score: 1, // Assume no change
      rawValue: 'not measured',
      weight: metric.weight,
    };
  }

  /**
   * Compare with baseline
   */
  private compareWithBaseline(
    currentScore: number,
    currentMetrics: MetricResult[],
    baseline: { branch: string; score?: number; test?: TestResult }
  ): BaselineComparison {
    const baselineScore = baseline.score ?? 0;
    const improvement = currentScore - baselineScore;
    const regressions: Regression[] = [];

    // Check for test regressions
    if (baseline.test && currentMetrics.length > 0) {
      const testMetric = currentMetrics.find((m) => m.type === 'tests');
      if (testMetric && baseline.test.total > 0) {
        const baselinePassRate = baseline.test.passed / baseline.test.total;
        const currentPassRate = testMetric.score;

        if (currentPassRate < baselinePassRate - 0.01) {
          const severity = this.getRegressionSeverity(baselinePassRate, currentPassRate);
          regressions.push({
            metric: 'tests',
            baselineValue: baselinePassRate,
            currentValue: currentPassRate,
            severity,
          });
        }
      }
    }

    return {
      baselineBranch: baseline.branch,
      baselineScore,
      improvement,
      improved: improvement > 0,
      regressions,
    };
  }

  private getRegressionSeverity(
    baseline: number,
    current: number
  ): 'minor' | 'major' | 'critical' {
    const drop = baseline - current;

    if (drop > 0.2) return 'critical';
    if (drop > 0.1) return 'major';
    return 'minor';
  }
}

/**
 * Factory function
 */
export function createEvaluator(config?: Partial<EvaluatorConfig>): Evaluator {
  return new Evaluator(config);
}
