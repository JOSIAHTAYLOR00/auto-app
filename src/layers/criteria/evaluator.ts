/**
 * Criteria Evaluator
 * Evaluates experiments against defined criteria
 */

import { spawn } from 'node:child_process';
import type { LLMClient } from '../../llm/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { FileChange } from '../../core/types.js';
import type { Goal } from '../goal/types.js';
import type {
  Criterion,
  CriteriaConfig,
  CriterionResult,
  GeneratedTest,
} from './types.js';
import { LLMJudge, createLLMJudge } from './judge.js';

export interface CriteriaEvaluationResult {
  passed: boolean;
  score: number;
  criteriaResults: CriterionResult[];
  baselinePassed: boolean;
  summary: string;
}

export interface CriteriaEvaluatorOptions {
  logger?: Logger;
}

export class CriteriaEvaluator {
  private readonly llm: LLMClient;
  private readonly logger: Logger;
  private readonly judge: LLMJudge;

  constructor(llm: LLMClient, options: CriteriaEvaluatorOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('criteria-evaluator');
    this.judge = createLLMJudge(llm);
  }

  /**
   * Evaluate an experiment against all criteria
   */
  async evaluate(
    config: CriteriaConfig,
    changes: FileChange[],
    goal: Goal,
    projectRoot: string,
    tests: GeneratedTest[],
    buildCommand?: string,
    testCommand?: string
  ): Promise<CriteriaEvaluationResult> {
    const results: CriterionResult[] = [];
    let baselinePassed = true;

    // 1. Check baseline requirements (build passes, existing tests pass)
    if (config.requireBuildPass && buildCommand) {
      const buildResult = await this.runCommand(buildCommand, projectRoot);
      if (!buildResult.success) {
        baselinePassed = false;
        this.logger.warn('Build failed');
      }
    }

    if (config.requireExistingTestsPass && testCommand) {
      const testResult = await this.runCommand(testCommand, projectRoot);
      if (!testResult.success) {
        baselinePassed = false;
        this.logger.warn('Existing tests failed');
      }
    }

    // 2. Run generated tests for functional/performance criteria
    for (const test of tests) {
      const criterion = config.criteria.find((c) => c.id === test.criterionId);
      if (!criterion) continue;

      if (testCommand) {
        const testResult = await this.runCommand(
          `${testCommand} ${test.testFile}`,
          projectRoot
        );

        results.push({
          criterionId: criterion.id,
          passed: testResult.success,
          score: testResult.success ? 1 : 0,
          details: testResult.success
            ? 'Test passed'
            : `Test failed: ${testResult.error?.slice(0, 200) || 'Unknown error'}`,
        });
      }
    }

    // 3. Evaluate quality criteria with LLM-as-judge
    const qualityCriteria = config.criteria.filter((c) => c.type === 'quality');
    if (qualityCriteria.length > 0) {
      const judgeResults = await this.judge.evaluateCriteria(
        qualityCriteria,
        changes,
        goal,
        projectRoot
      );
      results.push(...judgeResults);
    }

    // 4. Calculate aggregate score
    const { score, passed } = this.calculateScore(config, results, baselinePassed);

    // 5. Build summary
    const summary = this.buildSummary(results, passed, score);

    return {
      passed,
      score,
      criteriaResults: results,
      baselinePassed,
      summary,
    };
  }

  private calculateScore(
    config: CriteriaConfig,
    results: CriterionResult[],
    baselinePassed: boolean
  ): { score: number; passed: boolean } {
    // If baseline failed, experiment fails
    if (!baselinePassed) {
      return { score: 0, passed: false };
    }

    // Check required criteria
    const requiredCriteria = config.criteria.filter((c) => c.priority === 'required');
    for (const required of requiredCriteria) {
      const result = results.find((r) => r.criterionId === required.id);
      if (result && !result.passed) {
        // Required criterion failed
        const otherScores = results.reduce((sum, r) => sum + r.score * (
          config.criteria.find((c) => c.id === r.criterionId)?.weight ?? 1
        ), 0);
        const totalWeight = results.reduce((sum, r) => sum + (
          config.criteria.find((c) => c.id === r.criterionId)?.weight ?? 1
        ), 0);

        return {
          score: totalWeight > 0 ? otherScores / totalWeight : 0,
          passed: false,
        };
      }
    }

    // Calculate weighted score
    let totalScore = 0;
    let totalWeight = 0;

    for (const result of results) {
      const criterion = config.criteria.find((c) => c.id === result.criterionId);
      const weight = criterion?.weight ?? 1;

      totalScore += result.score * weight;
      totalWeight += weight;
    }

    const score = totalWeight > 0 ? totalScore / totalWeight : 0;
    const passed = score >= config.minScore;

    return { score, passed };
  }

  private buildSummary(
    results: CriterionResult[],
    passed: boolean,
    score: number
  ): string {
    const passedCount = results.filter((r) => r.passed).length;
    const totalCount = results.length;

    let summary = `${passedCount}/${totalCount} criteria met (${(score * 100).toFixed(1)}%)`;

    if (passed) {
      summary = '✓ ' + summary;
    } else {
      const failed = results.filter((r) => !r.passed);
      if (failed.length > 0) {
        summary = '✗ ' + summary + '\n  Failed: ' + failed
          .map((f) => f.details.slice(0, 50))
          .join(', ');
      }
    }

    return summary;
  }

  private runCommand(
    command: string,
    cwd: string
  ): Promise<{ success: boolean; error?: string }> {
    return new Promise((resolve) => {
      const [cmd, ...args] = command.split(' ');

      const proc = spawn(cmd!, args, {
        cwd,
        shell: true,
        timeout: 120000,
      });

      let stderr = '';

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        resolve({
          success: code === 0,
          error: code !== 0 ? stderr : undefined,
        });
      });

      proc.on('error', (error) => {
        resolve({
          success: false,
          error: error.message,
        });
      });
    });
  }
}

/**
 * Factory function
 */
export function createCriteriaEvaluator(
  llm: LLMClient,
  options?: CriteriaEvaluatorOptions
): CriteriaEvaluator {
  return new CriteriaEvaluator(llm, options);
}
