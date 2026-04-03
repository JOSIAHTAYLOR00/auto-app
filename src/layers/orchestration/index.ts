/**
 * Orchestration Layer
 * Main experiment loop that coordinates all layers
 */

import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import type { LLMClient } from '../../llm/types.js';
import type { Experiment, FileChange, UUID } from '../../core/types.js';
import type { ASEFConfig } from '../../core/config.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import { GitManager, createGitManager } from '../../integrations/git.js';
import { GoalParser, createGoalParser, type Goal } from '../goal/index.js';
import {
  CodeGenerator,
  createCodeGenerator,
  type GenerationResult,
  type ExperimentFeedback,
} from '../generation/index.js';
import { Executor, createExecutor, type BuildResult, type TestResult } from '../execution/index.js';
import { Evaluator, createEvaluator, type EvaluationResult } from '../evaluation/index.js';
import { Selector, createSelector, type ExperimentWithEval } from '../selection/index.js';
import {
  type CriteriaConfig,
  type GeneratedTest,
  CriteriaEvaluator,
  createCriteriaEvaluator,
} from '../criteria/index.js';
import {
  type Baseline,
  type RegressionReport,
  compareToBaseline,
  formatRegressionReportForPrompt,
} from '../baseline/index.js';
import {
  type ExperimentSummary as ReflectionSummary,
  type ReflectionResult,
  type SelectionResult,
  reflectOnExperiment,
  selectBestExperiment,
  formatSummariesForContext,
} from './reflection.js';

/**
 * Truncate large output strings to prevent memory bloat
 * Keeps first and last portions to preserve useful error context
 */
const MAX_OUTPUT_SIZE = 4000; // ~4KB per error
function truncateOutput(output: string | undefined): string {
  if (!output) return '';
  if (output.length <= MAX_OUTPUT_SIZE) return output;

  const halfSize = Math.floor(MAX_OUTPUT_SIZE / 2) - 20;
  return output.slice(0, halfSize) + '\n\n... [truncated] ...\n\n' + output.slice(-halfSize);
}

/**
 * Options for running an experiment
 */
export interface RunOptions {
  /** The improvement goal */
  goal: string;

  /** Project root directory */
  projectRoot: string;

  /** Configuration */
  config: ASEFConfig;

  /** LLM client */
  llm: LLMClient;

  /** Number of parallel experiments (future) */
  parallel?: number;

  /** Maximum generations */
  maxGenerations?: number;

  /** Callback for progress updates */
  onProgress?: (event: ProgressEvent) => void;

  /** Criteria-based evaluation config (if using smart scoring) */
  criteriaConfig?: CriteriaConfig;

  /** Generated tests for criteria */
  generatedTests?: GeneratedTest[];

  /** Baseline state captured at start of run (for regression detection) */
  baseline?: Baseline;

  /** Callback to check if stop was requested (for graceful shutdown) */
  shouldStop?: () => boolean;
}

/**
 * Progress event types
 */
export type ProgressEvent =
  | { type: 'goal_parsed'; goal: Goal }
  | { type: 'experiment_started'; experimentId: UUID; generation: number }
  | { type: 'code_generated'; experimentId: UUID; changes: FileChange[] }
  | { type: 'build_complete'; experimentId: UUID; result: BuildResult }
  | { type: 'test_complete'; experimentId: UUID; result: TestResult }
  | { type: 'regression_check'; experimentId: UUID; hasRegressions: boolean; regressionCount: number }
  | { type: 'evaluation_complete'; experimentId: UUID; result: EvaluationResult }
  | { type: 'criteria_evaluated'; experimentId: UUID; passed: number; total: number; score: number }
  | { type: 'experiment_complete'; experimentId: UUID; success: boolean; score: number }
  | { type: 'reflection_complete'; experimentId: UUID; reflection: ReflectionResult }
  | { type: 'llm_satisfied'; experimentId: UUID; reasoning: string }
  | { type: 'llm_wants_another'; generation: number; reasoning: string; nextIdea: string }
  | { type: 'learning_from_failure'; generation: number; failureReason: string; insight: string }
  | { type: 'generation_failed'; generation: number; maxGenerations: number; error: string }
  | { type: 'selection_complete'; selectedId: UUID | null; score: number; reasoning: string }
  | { type: 'max_attempts_reached'; wantsToContinue: boolean; reason: string }
  | { type: 'changes_applied'; changes: FileChange[] }
  | { type: 'budget_exceeded'; spent: number; budget: number }
  | { type: 'error'; message: string; error?: Error };

/**
 * Result of running the improvement loop
 */
export interface RunResult {
  success: boolean;
  goal: Goal;
  experiments: ExperimentSummary[];
  bestExperiment?: ExperimentSummary;
  changesApplied: boolean;
  finalScore: number;
  duration: number;
}

/**
 * Summary of an experiment
 */
export interface ExperimentSummary {
  id: UUID;
  generation: number;
  changes: FileChange[];
  score: number;
  passed: boolean;
  evaluation: EvaluationResult;
}

/**
 * Main orchestrator class
 */
export class Orchestrator {
  private readonly logger: Logger;
  private readonly llm: LLMClient;
  private readonly goalParser: GoalParser;
  private readonly generator: CodeGenerator;
  private readonly executor: Executor;
  private readonly evaluator: Evaluator;
  private readonly criteriaEvaluator: CriteriaEvaluator;
  private readonly selector: Selector;
  private git: GitManager | null = null;

  constructor(
    llm: LLMClient,
    config: ASEFConfig,
    options: { logger?: Logger } = {}
  ) {
    this.logger = options.logger ?? componentLogger('orchestrator');
    this.llm = llm;

    this.goalParser = createGoalParser(llm);
    this.generator = createCodeGenerator(llm);
    this.executor = createExecutor();
    this.evaluator = createEvaluator({
      minScore: config.evaluation.minScore,
      requireBuild: true,
      requireTests: config.safety.requireTests,
    });
    this.criteriaEvaluator = createCriteriaEvaluator(llm);
    this.selector = createSelector({
      minScore: config.evaluation.minScore,
    });
  }

  /**
   * Run the improvement loop
   */
  async run(options: RunOptions): Promise<RunResult> {
    const startTime = Date.now();
    const experiments: ExperimentSummary[] = [];

    const emit = (event: ProgressEvent) => {
      options.onProgress?.(event);
    };

    try {
      // Initialize git
      this.git = createGitManager(options.projectRoot, {
        branchPrefix: options.config.isolation.branchPrefix,
      });

      // Parse goal
      this.logger.info('Parsing goal', { goal: options.goal });
      const { goal } = await this.goalParser.parse({
        prompt: options.goal,
        projectRoot: options.projectRoot,
        buildCommand: options.config.project.buildCommand,
        testCommand: options.config.project.testCommand,
      });
      emit({ type: 'goal_parsed', goal });

      // Get baseline (current state)
      const baseline = await this.getBaseline(options);

      // Run experiment
      const maxGenerations = options.maxGenerations
        ?? options.config.experimentation.maxAttempts
        ?? options.config.experimentation.generations;
      const budget = options.config.llm.budget;

      // Maximum fix iterations within a generation (for build errors)
      const maxFixIterations = 5;

      // Track feedback from previous attempts for learning
      // MEMORY: Keep only last 5 to prevent unbounded growth
      const experimentFeedback: ExperimentFeedback[] = [];
      const MAX_FEEDBACK_HISTORY = 5;

      // Track reflection summaries for cross-experiment learning
      // MEMORY: Keep only last 3 for context (older ones less relevant)
      const reflectionSummaries: ReflectionSummary[] = [];
      const MAX_REFLECTION_SUMMARIES = 3;

      // Track total iterations to prevent infinite loops
      let totalIterations = 0;
      const maxTotalIterations = maxGenerations * maxFixIterations;

      // Track if LLM is satisfied (for early exit)
      let llmSatisfied = false;

      // Helper to check if we should stop
      const checkStop = () => {
        if (options.shouldStop?.()) {
          throw new Error('Stop requested');
        }
      };

      for (let generation = 1; generation <= maxGenerations && !llmSatisfied; generation++) {
        // Check if stop was requested
        checkStop();

        // Check budget before starting generation
        if (budget !== undefined) {
          const currentCost = options.llm.getCost();
          if (currentCost >= budget) {
            this.logger.warn('Budget exceeded, stopping experiment', {
              budget,
              spent: currentCost,
            });
            emit({
              type: 'budget_exceeded',
              spent: currentCost,
              budget,
            });
            break;
          }
        }

        this.logger.info('Starting generation', { generation, maxGenerations });

        const experimentId = randomUUID();
        emit({ type: 'experiment_started', experimentId, generation });

        // Create experiment branch
        const branchName = await this.git.createExperimentBranch(experimentId);

        // Track state for this generation's fix iterations
        let buildSucceeded = false;
        let lastGenResult: GenerationResult | undefined;
        let lastBuildResult: BuildResult | undefined;
        let lastTestResult: TestResult | undefined;

        // Inner loop: keep trying to fix until build succeeds (or we hit iteration limit)
        for (let fixIteration = 1; fixIteration <= maxFixIterations && !buildSucceeded; fixIteration++) {
          totalIterations++;

          // Safety: prevent infinite loops
          if (totalIterations > maxTotalIterations) {
            this.logger.warn('Max total iterations reached, stopping', { totalIterations });
            break;
          }

          // Emit learning event if we have previous failures
          if (experimentFeedback.length > 0) {
            const lastFailure = experimentFeedback[experimentFeedback.length - 1];
            if (lastFailure && !lastFailure.success) {
              const insight = this.getFailureInsight(lastFailure);
              emit({
                type: 'learning_from_failure',
                generation,
                failureReason: lastFailure.failureReason || 'unknown',
                insight,
              });
            }
          }

          const isFixAttempt = fixIteration > 1;
          this.logger.info(isFixAttempt ? 'Attempting to fix build errors' : 'Generating code', {
            generation,
            fixIteration,
          });

          try {
            // Build cross-experiment context if we have previous reflections
            const crossExperimentContext = reflectionSummaries.length > 0
              ? formatSummariesForContext(reflectionSummaries)
              : undefined;

            // Check stop before LLM call (can be long-running)
            checkStop();

            // Generate or fix code (include previous attempts for learning)
            const genResult = await this.generator.generate({
              goal,
              projectRoot: options.projectRoot,
              context: {
                relevantFiles: [], // Will be built internally
                previousAttempts: experimentFeedback.length > 0 ? experimentFeedback : undefined,
                isFixAttempt,
                fixIteration,
                crossExperimentContext, // High-level context from previous experiments
              },
              constraints: {
                maxFiles: options.config.safety.maxFileChanges,
                forbiddenPaths: options.config.safety.forbiddenPaths,
                requireTests: options.config.safety.requireTests,
              },
            });
            emit({ type: 'code_generated', experimentId, changes: genResult.changes });
            lastGenResult = genResult;

            if (genResult.changes.length === 0) {
              this.logger.warn('No changes generated');
              // Record feedback about empty generation
              experimentFeedback.push({
                generation,
                changes: [],
                success: false,
                score: 0,
                failureReason: 'unknown',
                notes: ['No changes were generated. Try a different approach.'],
              });
              continue;
            }

            // Revert previous changes if this is a fix attempt
            if (isFixAttempt) {
              await this.git.checkout(branchName); // Reset to branch start
            }

            // Apply changes
            this.applyChanges(genResult.changes, options.projectRoot);

            // Build
            let buildResult: BuildResult | undefined;
            if (options.config.project.buildCommand) {
              checkStop();
              buildResult = await this.executor.build(
                options.config.project.buildCommand,
                options.projectRoot
              );
              emit({ type: 'build_complete', experimentId, result: buildResult });
              lastBuildResult = buildResult;

              if (!buildResult.success) {
                this.logger.warn('Build failed, will attempt to fix', {
                  exitCode: buildResult.exitCode,
                  fixIteration,
                  maxFixIterations,
                });

                // Capture build failure feedback for next fix iteration
                const buildFeedback: ExperimentFeedback = {
                  generation,
                  changes: genResult.changes,
                  success: false,
                  score: 0,
                  approach: genResult.explanation,
                  failureReason: 'build_error',
                  buildError: truncateOutput(buildResult.stderr || buildResult.stdout),
                  notes: [
                    `Build failed on fix iteration ${fixIteration}/${maxFixIterations}.`,
                    'Analyze the error and fix the code.',
                  ],
                };
                experimentFeedback.push(buildFeedback);

                // Continue to next fix iteration
                continue;
              }
            }

            // Build succeeded! Mark it and continue to tests
            buildSucceeded = true;
            this.logger.info('Build succeeded', { generation, fixIteration });

            // Test
            let testResult: TestResult | undefined;
            if (options.config.project.testCommand) {
              checkStop();
              testResult = await this.executor.test(
                options.config.project.testCommand,
                options.projectRoot
              );
              emit({ type: 'test_complete', experimentId, result: testResult });
              lastTestResult = testResult;
            }

          } catch (error) {
            // Handle generation errors within fix iteration
            const errorMsg = error instanceof Error ? error.message : String(error);
            this.logger.warn('Generation error in fix iteration', {
              generation,
              fixIteration,
              error: errorMsg,
            });

            experimentFeedback.push({
              generation,
              changes: [],
              success: false,
              score: 0,
              failureReason: errorMsg.includes('parse') ? 'parse_error' : 'unknown',
              notes: [errorMsg],
            });

            // Continue to next fix iteration
            continue;
          }
        }

        // After fix iterations, evaluate if we got a successful build
        if (!buildSucceeded || !lastGenResult) {
          this.logger.warn('Generation failed to produce building code after all fix iterations', {
            generation,
            maxFixIterations,
          });

          emit({
            type: 'generation_failed',
            generation,
            maxGenerations,
            error: 'Failed to produce building code after multiple attempts',
          });

          // Clean up and try next generation with a fresh approach
          await this.git.checkout(options.config.project.branch ?? 'main');
          if (options.config.isolation.cleanupOnFailure) {
            try {
              await this.git.deleteBranch(branchName, true);
            } catch {
              // Ignore cleanup errors
            }
          }
          continue;
        }

        // We have a successful build - now evaluate tests and criteria
        const genResult = lastGenResult;
        const buildResult = lastBuildResult;
        const testResult = lastTestResult;

        try {

          // Regression check (compare to baseline if available)
          let regressionReport: RegressionReport | undefined;
          if (options.baseline) {
            try {
              regressionReport = await compareToBaseline(
                options.projectRoot,
                options.baseline,
                {
                  buildCommand: options.config.project.buildCommand,
                  testCommand: options.config.project.testCommand,
                  timeout: options.config.safety.maxExperimentTime,
                }
              );
              emit({
                type: 'regression_check',
                experimentId,
                hasRegressions: regressionReport.hasRegressions,
                regressionCount: regressionReport.regressions.length,
              });
            } catch (error) {
              this.logger.warn('Regression check failed', { error });
            }
          }

          // Evaluate using criteria if provided, otherwise use default evaluator
          let evalResult: EvaluationResult;

          if (options.criteriaConfig && options.criteriaConfig.criteria.length > 0) {
            // Use criteria-based evaluation
            const criteriaResult = await this.criteriaEvaluator.evaluate(
              options.criteriaConfig,
              genResult.changes,
              goal,
              options.projectRoot,
              options.generatedTests ?? [],
              options.config.project.buildCommand,
              options.config.project.testCommand
            );

            emit({
              type: 'criteria_evaluated',
              experimentId,
              passed: criteriaResult.criteriaResults.filter((r) => r.passed).length,
              total: criteriaResult.criteriaResults.length,
              score: criteriaResult.score,
            });

            // Convert to standard EvaluationResult
            evalResult = {
              experimentId,
              goalId: goal.id,
              score: criteriaResult.score,
              passed: criteriaResult.passed,
              metrics: criteriaResult.criteriaResults.map((r) => ({
                name: r.criterionId,
                type: 'custom' as const,
                score: r.score,
                rawValue: r.details,
                weight: 1,
              })),
              reasons: [criteriaResult.summary],
              evaluatedAt: Date.now(),
            };
          } else {
            // Use default evaluation
            evalResult = this.evaluator.evaluate({
              experimentId,
              goalId: goal.id,
              build: buildResult,
              test: testResult,
              metrics: goal.metrics,
              baseline: baseline ? {
                branch: options.config.project.branch ?? 'main',
                test: baseline.test,
                score: baseline.score,
              } : undefined,
            });
          }

          emit({ type: 'evaluation_complete', experimentId, result: evalResult });

          const summary: ExperimentSummary = {
            id: experimentId,
            generation,
            changes: genResult.changes,
            score: evalResult.score,
            passed: evalResult.passed,
            evaluation: evalResult,
          };
          experiments.push(summary);

          emit({
            type: 'experiment_complete',
            experimentId,
            success: evalResult.passed,
            score: evalResult.score,
          });

          // Capture feedback for learning (whether success or failure)
          const feedback: ExperimentFeedback = {
            generation,
            changes: genResult.changes,
            success: evalResult.passed,
            score: evalResult.score,
            approach: genResult.explanation,
          };

          // Check for regressions first - they override other results
          if (regressionReport?.hasRegressions) {
            // Force failure if regressions detected
            evalResult.passed = false;
            evalResult.score = Math.max(0, evalResult.score - 0.5); // Penalize heavily
            evalResult.reasons.push(
              `REGRESSIONS DETECTED: ${regressionReport.regressions.length} regression(s) found`
            );
            feedback.failureReason = 'regression';
            feedback.regressionReport = formatRegressionReportForPrompt(regressionReport);
            feedback.notes = [
              'Previously working functionality is now broken.',
              ...regressionReport.regressions.map(r => `[${r.type}] ${r.description}`),
            ];
          } else if (!evalResult.passed) {
            // Add failure details if not successful (and no regressions)
            if (buildResult && !buildResult.success) {
              feedback.failureReason = 'build_error';
              feedback.buildError = truncateOutput(buildResult.stderr || buildResult.stdout);
            } else if (testResult && !testResult.success) {
              feedback.failureReason = 'test_failure';
              feedback.testError = truncateOutput(testResult.stderr || testResult.stdout);
              // Extract failed test names if possible
              if (testResult.failed > 0) {
                feedback.failedTests = [`${testResult.failed} test(s) failed`];
              }
            } else {
              feedback.failureReason = 'criteria_not_met';
              feedback.failedCriteria = evalResult.reasons
                .filter(r => !r.includes('All criteria'))
                .map(r => ({ description: r, reason: r }));
            }
          }

          experimentFeedback.push(feedback);
          // MEMORY: Prune old feedback to prevent unbounded growth
          if (experimentFeedback.length > MAX_FEEDBACK_HISTORY) {
            experimentFeedback.splice(0, experimentFeedback.length - MAX_FEEDBACK_HISTORY);
          }
          this.logger.debug('Captured experiment feedback', {
            generation,
            success: feedback.success,
            failureReason: feedback.failureReason,
          });

          // === REFLECTION PHASE ===
          // Have the LLM reflect on this experiment and decide if it's satisfied
          this.logger.info('Starting reflection phase', { generation, experimentId });

          const reflection = await reflectOnExperiment(
            this.llm,
            goal,
            generation,
            genResult.changes,
            buildResult?.success ?? true,
            buildResult?.stdout || '',
            testResult?.success ?? true,
            testResult?.stdout || '',
            regressionReport,
            evalResult.score,
            reflectionSummaries
          );

          emit({
            type: 'reflection_complete',
            experimentId,
            reflection,
          });

          // Store the summary for cross-experiment learning
          reflectionSummaries.push(reflection.summary);
          // MEMORY: Prune old summaries to prevent unbounded growth
          if (reflectionSummaries.length > MAX_REFLECTION_SUMMARIES) {
            reflectionSummaries.splice(0, reflectionSummaries.length - MAX_REFLECTION_SUMMARIES);
          }

          this.logger.info('Reflection complete', {
            generation,
            goalMet: reflection.goalMet,
            confidenceScore: reflection.confidenceScore,
            shouldTryAnother: reflection.shouldTryAnother,
          });

          // Check if LLM is satisfied
          if (reflection.goalMet && !reflection.shouldTryAnother) {
            this.logger.info('LLM is satisfied with result', {
              experimentId,
              reasoning: reflection.reasoning,
            });
            emit({
              type: 'llm_satisfied',
              experimentId,
              reasoning: reflection.reasoning,
            });
            llmSatisfied = true;
            break;
          } else if (reflection.shouldTryAnother) {
            this.logger.info('LLM wants to try another approach', {
              generation,
              reasoning: reflection.reasoning,
              nextIdea: reflection.nextApproachIdea,
            });
            emit({
              type: 'llm_wants_another',
              generation,
              reasoning: reflection.reasoning,
              nextIdea: reflection.nextApproachIdea || 'Exploring alternative approaches',
            });
            // Continue to next generation
          }
        } catch (error) {
          // Handle generation/execution errors - log and continue to next generation
          const errorMsg = error instanceof Error ? error.message : String(error);
          this.logger.warn('Generation failed, will retry', {
            generation,
            maxGenerations,
            error: errorMsg,
          });

          // Capture feedback about the failure for learning
          const failureFeedback: ExperimentFeedback = {
            generation,
            changes: [],
            success: false,
            score: 0,
            failureReason: errorMsg.includes('parse') ? 'parse_error' : 'unknown',
            notes: [errorMsg],
          };
          experimentFeedback.push(failureFeedback);

          emit({
            type: 'generation_failed',
            generation,
            maxGenerations,
            error: errorMsg,
          });
          // Continue to next generation instead of failing completely
        } finally {
          // Clean up: revert changes and switch back
          await this.git.checkout(options.config.project.branch ?? 'main');

          // Clean up experiment branch if configured
          if (options.config.isolation.cleanupOnFailure) {
            try {
              await this.git.deleteBranch(branchName, true);
            } catch {
              // Ignore cleanup errors
            }
          }
        }
      }

      // === SELECTION PHASE ===
      // Use LLM to select the best experiment if we have multiple
      let best: ExperimentSummary | undefined;
      let selectionReasoning = 'No experiments completed';

      if (reflectionSummaries.length > 0) {
        // Use LLM-driven selection
        const selectionResult = await selectBestExperiment(
          this.llm,
          goal,
          reflectionSummaries
        );

        this.logger.info('LLM selection complete', {
          bestExperimentNumber: selectionResult.bestExperimentNumber,
          confidence: selectionResult.confidence,
          wantsToContinue: selectionResult.wantsToContinue,
        });

        // Find the best experiment by generation number
        best = experiments.find(e => e.generation === selectionResult.bestExperimentNumber);
        selectionReasoning = selectionResult.reasoning;

        // Check if we hit max attempts but LLM wants to continue
        if (!llmSatisfied && selectionResult.wantsToContinue) {
          emit({
            type: 'max_attempts_reached',
            wantsToContinue: true,
            reason: selectionResult.continueReason || 'LLM believes more experimentation could yield better results',
          });
        }
      } else if (experiments.length > 0) {
        // Fallback: use simple selector if no reflections available
        const experimentsWithEval: ExperimentWithEval[] = experiments.map((e) => ({
          experiment: {
            id: e.id,
            goalId: goal.id,
            generation: e.generation,
            status: 'completed' as const,
            changes: e.changes,
            evaluation: e.evaluation,
            startedAt: startTime,
            completedAt: Date.now(),
          },
          evaluation: e.evaluation,
        }));

        const selection = this.selector.select(experimentsWithEval);
        best = experiments.find((e) => selection.selected.some((s) => s.id === e.id));
        selectionReasoning = 'Selected highest scoring experiment (fallback)';
      }

      emit({
        type: 'selection_complete',
        selectedId: best?.id ?? null,
        score: best?.score ?? 0,
        reasoning: selectionReasoning,
      });

      // Apply winning changes
      let changesApplied = false;
      if (best && best.passed) {
        // Re-apply the winning changes to main
        this.applyChanges(best.changes, options.projectRoot);
        changesApplied = true;
        emit({ type: 'changes_applied', changes: best.changes });

        this.logger.info('Applied winning changes', {
          experimentId: best.id,
          changeCount: best.changes.length,
        });
      }

      return {
        success: best?.passed ?? false,
        goal,
        experiments,
        bestExperiment: best,
        changesApplied,
        finalScore: best?.score ?? 0,
        duration: Date.now() - startTime,
      };
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      emit({ type: 'error', message: err.message, error: err });
      this.logger.error('Orchestration failed', error);

      throw error;
    }
  }

  /**
   * Get baseline metrics from current state
   */
  private async getBaseline(options: RunOptions): Promise<{ test?: TestResult; score?: number } | undefined> {
    if (!options.config.project.testCommand) {
      return undefined;
    }

    try {
      const testResult = await this.executor.test(
        options.config.project.testCommand,
        options.projectRoot
      );

      const score = testResult.total > 0 ? testResult.passed / testResult.total : 0;

      return { test: testResult, score };
    } catch {
      return undefined;
    }
  }

  /**
   * Apply file changes to disk
   */
  private applyChanges(changes: FileChange[], projectRoot: string): void {
    for (const change of changes) {
      const fullPath = resolve(projectRoot, change.path);

      switch (change.type) {
        case 'create':
        case 'modify':
          if (change.content) {
            const dir = dirname(fullPath);
            if (!existsSync(dir)) {
              mkdirSync(dir, { recursive: true });
            }
            writeFileSync(fullPath, change.content, 'utf-8');
          }
          break;

        case 'delete':
          if (existsSync(fullPath)) {
            rmSync(fullPath);
          }
          break;
      }
    }
  }

  /**
   * Get a human-readable insight from a failure
   */
  private getFailureInsight(feedback: ExperimentFeedback): string {
    switch (feedback.failureReason) {
      case 'build_error':
        if (feedback.buildError) {
          // Extract key error
          const lines = feedback.buildError.split('\n');
          for (const line of lines) {
            if (line.includes('error') || line.includes('Error')) {
              return line.slice(0, 100);
            }
          }
        }
        return 'Build failed - checking syntax and imports';

      case 'test_failure':
        if (feedback.failedTests && feedback.failedTests.length > 0) {
          return `Tests failed: ${feedback.failedTests[0]}`;
        }
        return 'Tests failed - adjusting implementation';

      case 'criteria_not_met':
        if (feedback.failedCriteria && feedback.failedCriteria.length > 0) {
          return `Criteria not met: ${feedback.failedCriteria[0]?.description.slice(0, 50)}`;
        }
        return 'Acceptance criteria not satisfied';

      case 'parse_error':
        return 'Response format was invalid - adjusting output format';

      default:
        return 'Analyzing failure and adjusting approach';
    }
  }
}

/**
 * Factory function
 */
export function createOrchestrator(
  llm: LLMClient,
  config: ASEFConfig,
  options?: { logger?: Logger }
): Orchestrator {
  return new Orchestrator(llm, config, options);
}
