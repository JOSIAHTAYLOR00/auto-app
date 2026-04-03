/**
 * Criteria Generator
 * Uses LLM to propose acceptance criteria for a goal
 */

import { randomUUID } from 'node:crypto';
import type { LLMClient } from '../../llm/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { Goal } from '../goal/types.js';
import type {
  Criterion,
  ProposedCriterion,
  CriterionType,
  CriterionPriority,
} from './types.js';
import type { CodebaseAnalysis, UserMetric } from '../analysis/types.js';
import {
  formatForPrompt,
  loadUserMetrics,
  formatUserMetricsForPrompt,
} from '../analysis/memory.js';

const CRITERIA_SYSTEM_PROMPT = `You are an expert software architect defining acceptance criteria for a development task.

Your job is to analyze a goal and propose specific, testable criteria that define success.

IMPORTANT RULES:
1. Each criterion should be independently testable
2. Be specific - avoid vague criteria like "works well"
3. Include both functional requirements AND quality aspects
4. Prioritize correctly - core functionality is "required", nice-to-haves are "bonus"
5. Think about edge cases and error handling
6. Consider the user experience, not just the code`;

const CRITERIA_PROMPT = `## Goal
{{goalSummary}}

## Description
{{goalDescription}}

{{codebaseContext}}

{{userMetrics}}

## Task
Propose 5-10 acceptance criteria for this goal. Mix of required functionality and bonus quality improvements.

IMPORTANT:
- If "User-Defined Success Metrics" are listed above, you MUST include them as criteria (mark "Required" ones as priority: "required")
- Adapt criteria to match the project's framework, patterns, and conventions shown in the codebase context

Respond with JSON:
{
  "analysis": "Brief analysis of what success looks like",
  "criteria": [
    {
      "description": "Clear, specific criterion",
      "type": "functional|performance|quality",
      "priority": "required|bonus",
      "rationale": "Why this criterion matters",
      "testable": true,
      "suggestedTest": "How to test this"
    }
  ]
}

TYPES:
- functional: Can be tested with code (renders correctly, handles input, etc.)
- performance: Measurable metric (load time, bundle size, etc.)
- quality: Subjective but important (code readability, UX, patterns)

PRIORITY:
- required: Must pass for the goal to be considered achieved
- bonus: Nice-to-have improvements that add to the score`;

export interface CriteriaGeneratorOptions {
  logger?: Logger;
}

export interface CriteriaContext {
  codebaseAnalysis?: CodebaseAnalysis | null;
  userMetrics?: UserMetric[];
  projectRoot?: string;
}

export class CriteriaGenerator {
  private readonly llm: LLMClient;
  private readonly logger: Logger;

  constructor(llm: LLMClient, options: CriteriaGeneratorOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('criteria-generator');
  }

  /**
   * Generate proposed criteria for a goal
   */
  async proposeCriteria(
    goal: Goal,
    context?: CriteriaContext
  ): Promise<ProposedCriterion[]> {
    this.logger.info('Generating criteria proposals', { goalId: goal.id });

    // Format codebase context if available
    let codebaseContextStr = '';
    if (context?.codebaseAnalysis) {
      codebaseContextStr = '## Codebase Context\n\n' + formatForPrompt(context.codebaseAnalysis, [
        'framework',
        'routing',
        'imports',
        'components',
        'database',
        'testing',
      ]);
      this.logger.debug('Including codebase context in criteria generation');
    }

    // Format user metrics if available
    let userMetricsStr = '';
    const metrics = context?.userMetrics ?? (context?.projectRoot ? loadUserMetrics(context.projectRoot) : []);
    if (metrics.length > 0) {
      userMetricsStr = formatUserMetricsForPrompt(metrics);
      this.logger.info(`Including ${metrics.length} user-defined metrics in criteria generation`);
    }

    const prompt = CRITERIA_PROMPT
      .replace('{{goalSummary}}', goal.summary)
      .replace('{{goalDescription}}', goal.description)
      .replace('{{codebaseContext}}', codebaseContextStr)
      .replace('{{userMetrics}}', userMetricsStr);

    const response = await this.llm.ask(prompt, CRITERIA_SYSTEM_PROMPT);

    const parsed = this.parseResponse(response);

    this.logger.info('Generated criteria proposals', {
      goalId: goal.id,
      count: parsed.length,
    });

    return parsed;
  }

  /**
   * Convert approved proposals to full criteria
   */
  convertToCriteria(
    proposals: ProposedCriterion[],
    acceptedIndices: number[]
  ): Criterion[] {
    return acceptedIndices
      .filter((i) => i >= 0 && i < proposals.length)
      .map((i) => {
        const proposal = proposals[i]!;
        return this.proposalToCriterion(proposal);
      });
  }

  /**
   * Create criterion from user-provided description
   */
  async createCustomCriterion(
    description: string,
    goal: Goal
  ): Promise<Criterion> {
    // Ask LLM to classify and flesh out the criterion
    const prompt = `Given this acceptance criterion for the goal "${goal.summary}":

"${description}"

Classify it and provide details:
{
  "type": "functional|performance|quality",
  "priority": "required|bonus",
  "testable": true/false,
  "suggestedTest": "How to test this"
}`;

    const response = await this.llm.ask(prompt, CRITERIA_SYSTEM_PROMPT);

    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          id: randomUUID(),
          description,
          type: this.normalizeType(parsed.type),
          priority: this.normalizePriority(parsed.priority),
          weight: parsed.priority === 'required' ? 1 : 0.5,
          judgingPrompt: parsed.type === 'quality'
            ? `Evaluate if this criterion is met: "${description}"`
            : undefined,
        };
      }
    } catch {
      // Fall back to defaults
    }

    return {
      id: randomUUID(),
      description,
      type: 'functional',
      priority: 'required',
      weight: 1,
    };
  }

  private parseResponse(response: string): ProposedCriterion[] {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in criteria response');
    }

    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const criteria = parsed.criteria || [];

      return criteria.map((c: Record<string, unknown>) => ({
        description: String(c.description || ''),
        type: this.normalizeType(c.type),
        priority: this.normalizePriority(c.priority),
        rationale: String(c.rationale || ''),
        testable: Boolean(c.testable ?? true),
        suggestedTest: c.suggestedTest ? String(c.suggestedTest) : undefined,
      }));
    } catch (error) {
      this.logger.error('Failed to parse criteria response', { error });
      throw new Error('Failed to parse criteria from LLM response');
    }
  }

  private proposalToCriterion(proposal: ProposedCriterion): Criterion {
    const weight = proposal.priority === 'required' ? 1 : 0.5;

    return {
      id: randomUUID(),
      description: proposal.description,
      type: proposal.type,
      priority: proposal.priority,
      weight,
      judgingPrompt: proposal.type === 'quality'
        ? `Evaluate if this criterion is met: "${proposal.description}". Consider: ${proposal.rationale}`
        : undefined,
    };
  }

  private normalizeType(type: unknown): CriterionType {
    const t = String(type).toLowerCase();
    if (t === 'functional' || t === 'performance' || t === 'quality' || t === 'custom') {
      return t;
    }
    return 'functional';
  }

  private normalizePriority(priority: unknown): CriterionPriority {
    const p = String(priority).toLowerCase();
    if (p === 'required' || p === 'bonus') {
      return p;
    }
    return 'required';
  }
}

/**
 * Factory function
 */
export function createCriteriaGenerator(
  llm: LLMClient,
  options?: CriteriaGeneratorOptions
): CriteriaGenerator {
  return new CriteriaGenerator(llm, options);
}
