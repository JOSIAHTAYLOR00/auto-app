/**
 * LLM-as-Judge Evaluator
 * Uses LLM to evaluate subjective criteria
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LLMClient } from '../../llm/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { Goal } from '../goal/types.js';
import type { Criterion, CriterionResult } from './types.js';
import type { FileChange } from '../../core/types.js';

const JUDGE_SYSTEM_PROMPT = `You are an expert code reviewer evaluating whether code changes meet specific acceptance criteria.

IMPORTANT RULES:
1. Be objective and fair in your assessment
2. Focus on whether the criterion is actually met, not perfection
3. Provide clear reasoning for your score
4. Consider partial credit where appropriate
5. Be specific about what's missing if criterion is not fully met`;

const JUDGE_PROMPT = `## Goal
{{goalSummary}}

## Criterion to Evaluate
{{criterionDescription}}

{{judgingPrompt}}

## Changes Made
{{changes}}

## Task
Evaluate whether this criterion has been met by the code changes.

Respond with JSON:
{
  "passed": true/false,
  "score": 0.0-1.0,
  "reasoning": "Clear explanation of your assessment",
  "strengths": ["What was done well"],
  "weaknesses": ["What could be improved"],
  "suggestions": ["Optional improvement suggestions"]
}

SCORING GUIDE:
- 1.0: Criterion fully met, excellent implementation
- 0.8: Criterion met with minor room for improvement
- 0.6: Criterion partially met, acceptable
- 0.4: Criterion weakly addressed, significant gaps
- 0.2: Criterion barely addressed
- 0.0: Criterion not met at all`;

export interface JudgeOptions {
  logger?: Logger;
}

export class LLMJudge {
  private readonly llm: LLMClient;
  private readonly logger: Logger;

  constructor(llm: LLMClient, options: JudgeOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('llm-judge');
  }

  /**
   * Evaluate all quality criteria against the changes
   */
  async evaluateCriteria(
    criteria: Criterion[],
    changes: FileChange[],
    goal: Goal,
    projectRoot: string
  ): Promise<CriterionResult[]> {
    const results: CriterionResult[] = [];

    // Filter to only quality criteria (LLM-judged)
    const qualityCriteria = criteria.filter((c) => c.type === 'quality');

    if (qualityCriteria.length === 0) {
      return results;
    }

    // Build changes summary
    const changesSummary = this.buildChangesSummary(changes, projectRoot);

    for (const criterion of qualityCriteria) {
      try {
        const result = await this.evaluateCriterion(
          criterion,
          changesSummary,
          goal
        );
        results.push(result);
      } catch (error) {
        this.logger.warn('Failed to evaluate criterion', {
          criterionId: criterion.id,
          error: error instanceof Error ? error.message : String(error),
        });

        results.push({
          criterionId: criterion.id,
          passed: false,
          score: 0,
          details: 'Evaluation failed',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return results;
  }

  /**
   * Evaluate a single criterion
   */
  private async evaluateCriterion(
    criterion: Criterion,
    changesSummary: string,
    goal: Goal
  ): Promise<CriterionResult> {
    this.logger.info('Evaluating criterion with LLM', {
      criterionId: criterion.id,
      description: criterion.description.slice(0, 50),
    });

    const prompt = JUDGE_PROMPT
      .replace('{{goalSummary}}', goal.summary)
      .replace('{{criterionDescription}}', criterion.description)
      .replace('{{judgingPrompt}}', criterion.judgingPrompt || '')
      .replace('{{changes}}', changesSummary);

    const response = await this.llm.ask(prompt, JUDGE_SYSTEM_PROMPT);
    const parsed = this.parseJudgmentResponse(response);

    return {
      criterionId: criterion.id,
      passed: parsed.passed,
      score: parsed.score,
      details: parsed.reasoning,
    };
  }

  /**
   * Quick evaluation of overall goal achievement
   */
  async evaluateGoalAchievement(
    goal: Goal,
    changes: FileChange[],
    projectRoot: string
  ): Promise<{
    achieved: boolean;
    confidence: number;
    reasoning: string;
  }> {
    const changesSummary = this.buildChangesSummary(changes, projectRoot);

    const prompt = `## Goal
${goal.summary}

## Description
${goal.description}

## Changes Made
${changesSummary}

## Task
Evaluate whether this goal has been achieved by the code changes.

Respond with JSON:
{
  "achieved": true/false,
  "confidence": 0.0-1.0,
  "reasoning": "Clear explanation",
  "missingElements": ["List anything required but missing"]
}`;

    const response = await this.llm.ask(prompt, JUDGE_SYSTEM_PROMPT);

    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          achieved: Boolean(parsed.achieved),
          confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0)),
          reasoning: String(parsed.reasoning || ''),
        };
      }
    } catch {
      // Fall through
    }

    return {
      achieved: false,
      confidence: 0,
      reasoning: 'Failed to parse evaluation response',
    };
  }

  private buildChangesSummary(
    changes: FileChange[],
    projectRoot: string
  ): string {
    const summaries: string[] = [];

    for (const change of changes.slice(0, 10)) { // Limit to 10 files
      let summary = `### ${change.path} (${change.type})\n`;

      if (change.content) {
        // Limit content to 200 lines
        const lines = change.content.split('\n');
        const content = lines.length > 200
          ? lines.slice(0, 200).join('\n') + '\n... (truncated)'
          : change.content;

        summary += '```\n' + content + '\n```\n';
      }

      summaries.push(summary);
    }

    if (changes.length > 10) {
      summaries.push(`... and ${changes.length - 10} more files`);
    }

    return summaries.join('\n');
  }

  private parseJudgmentResponse(response: string): {
    passed: boolean;
    score: number;
    reasoning: string;
  } {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in judgment response');
    }

    try {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        passed: Boolean(parsed.passed),
        score: Math.min(1, Math.max(0, Number(parsed.score) || 0)),
        reasoning: String(parsed.reasoning || ''),
      };
    } catch {
      throw new Error('Failed to parse judgment response');
    }
  }
}

/**
 * Factory function
 */
export function createLLMJudge(
  llm: LLMClient,
  options?: JudgeOptions
): LLMJudge {
  return new LLMJudge(llm, options);
}
