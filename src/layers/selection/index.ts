/**
 * Selection Layer
 * Selects the best experiment from a set of results
 */

import type { Experiment, SelectionResult } from '../../core/types.js';
import type { EvaluationResult } from '../evaluation/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';

export interface SelectionConfig {
  /** Minimum score to be considered */
  minScore: number;

  /** Prefer improvement over baseline */
  preferImprovement: boolean;

  /** How much to weight diversity */
  diversityWeight: number;
}

const DEFAULT_CONFIG: SelectionConfig = {
  minScore: 0.7,
  preferImprovement: true,
  diversityWeight: 0,
};

export interface ExperimentWithEval {
  experiment: Experiment;
  evaluation: EvaluationResult;
}

export class Selector {
  private readonly config: SelectionConfig;
  private readonly logger: Logger;

  constructor(config: Partial<SelectionConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.logger = componentLogger('selector');
  }

  /**
   * Select the best experiment from a set
   */
  select(experiments: ExperimentWithEval[]): SelectionResult {
    this.logger.debug('Selecting from experiments', { count: experiments.length });

    if (experiments.length === 0) {
      return {
        selected: [],
        discarded: [],
        reason: 'No experiments to select from',
      };
    }

    // Filter by minimum score
    const passing = experiments.filter(
      (e) => e.evaluation.passed && e.evaluation.score >= this.config.minScore
    );

    if (passing.length === 0) {
      this.logger.warn('No experiments passed minimum requirements');
      return {
        selected: [],
        discarded: experiments.map((e) => e.experiment),
        reason: `No experiments met minimum score of ${this.config.minScore}`,
      };
    }

    // Sort by score (descending)
    const sorted = [...passing].sort((a, b) => b.evaluation.score - a.evaluation.score);

    // Best experiment
    const best = sorted[0]!;
    const selected = [best.experiment];

    // All others are discarded
    const discarded = experiments
      .filter((e) => e.experiment.id !== best.experiment.id)
      .map((e) => e.experiment);

    const result: SelectionResult = {
      selected,
      discarded,
      reason: `Selected experiment with score ${(best.evaluation.score * 100).toFixed(1)}%`,
    };

    this.logger.info('Selection complete', {
      selectedId: best.experiment.id,
      score: best.evaluation.score,
      discardedCount: discarded.length,
    });

    return result;
  }

  /**
   * Rank experiments by score
   */
  rank(experiments: ExperimentWithEval[]): ExperimentWithEval[] {
    return [...experiments].sort((a, b) => {
      // Primary: score
      if (b.evaluation.score !== a.evaluation.score) {
        return b.evaluation.score - a.evaluation.score;
      }

      // Secondary: passed
      if (b.evaluation.passed !== a.evaluation.passed) {
        return b.evaluation.passed ? 1 : -1;
      }

      // Tertiary: improvement over baseline
      if (this.config.preferImprovement) {
        const aImprovement = a.evaluation.comparison?.improvement ?? 0;
        const bImprovement = b.evaluation.comparison?.improvement ?? 0;
        return bImprovement - aImprovement;
      }

      return 0;
    });
  }

  /**
   * Check if an experiment is better than another
   */
  isBetter(a: ExperimentWithEval, b: ExperimentWithEval): boolean {
    // Must pass to be better
    if (!a.evaluation.passed) return false;
    if (!b.evaluation.passed) return true;

    // Higher score wins
    return a.evaluation.score > b.evaluation.score;
  }
}

/**
 * Factory function
 */
export function createSelector(config?: Partial<SelectionConfig>): Selector {
  return new Selector(config);
}
