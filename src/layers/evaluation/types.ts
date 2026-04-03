/**
 * Evaluation Layer Types
 * Types for evaluating experiment results
 */

import type { UUID, MetricResult, MetricDefinition } from '../../core/types.js';
import type { BuildResult, TestResult } from '../execution/types.js';

/**
 * Input for evaluation
 */
export interface EvaluationInput {
  experimentId: UUID;
  goalId: UUID;

  /** Build result */
  build?: BuildResult;

  /** Test result */
  test?: TestResult;

  /** Metrics to evaluate against */
  metrics: MetricDefinition[];

  /** Baseline to compare against (optional) */
  baseline?: BaselineData;
}

/**
 * Baseline data for comparison
 */
export interface BaselineData {
  branch: string;
  build?: BuildResult;
  test?: TestResult;
  score?: number;
}

/**
 * Full evaluation result
 */
export interface EvaluationResult {
  experimentId: UUID;
  goalId: UUID;

  /** Overall score (0-1) */
  score: number;

  /** Whether the experiment passed minimum requirements */
  passed: boolean;

  /** Individual metric results */
  metrics: MetricResult[];

  /** Comparison with baseline */
  comparison?: BaselineComparison;

  /** Reasons for pass/fail */
  reasons: string[];

  /** Timestamp */
  evaluatedAt: number;
}

/**
 * Comparison with baseline
 */
export interface BaselineComparison {
  baselineBranch: string;
  baselineScore: number;
  improvement: number;
  improved: boolean;
  regressions: Regression[];
}

/**
 * A regression from baseline
 */
export interface Regression {
  metric: string;
  baselineValue: number;
  currentValue: number;
  severity: 'minor' | 'major' | 'critical';
}

/**
 * Evaluator configuration
 */
export interface EvaluatorConfig {
  /** Minimum score to pass */
  minScore: number;

  /** Whether build must succeed */
  requireBuild: boolean;

  /** Whether tests must pass */
  requireTests: boolean;

  /** Allow regressions in metrics */
  allowRegressions: boolean;

  /** Maximum allowed regression percentage */
  maxRegressionPercent: number;
}
