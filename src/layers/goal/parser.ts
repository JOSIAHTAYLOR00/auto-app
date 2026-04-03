/**
 * Goal Parser
 * Converts natural language goals into structured Goal objects using LLM
 */

import { randomUUID } from 'node:crypto';
import type { LLMClient } from '../../llm/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type {
  Goal,
  GoalType,
  GoalScope,
  GoalPriority,
  GoalParseInput,
  GoalParseResult,
  SuccessCriterion,
} from './types.js';

const GOAL_PARSE_SYSTEM_PROMPT = `You are an expert software architect analyzing improvement requests for a codebase.
Your task is to parse natural language goals into structured, actionable specifications.

You must respond with valid JSON matching the schema provided.
Be specific and actionable. Focus on measurable outcomes where possible.`;

const GOAL_PARSE_USER_PROMPT = `Analyze this improvement request and convert it to a structured goal.

**Request:** {{prompt}}

**Project Info:**
- Build command: {{buildCommand}}
- Test command: {{testCommand}}
- Known files: {{fileList}}

**Output JSON Schema:**
{
  "type": "improve|fix|add|refactor|optimize",
  "summary": "Brief one-line summary",
  "description": "Detailed description of what needs to be done",
  "scope": "file|module|feature|global",
  "priority": "low|medium|high|critical",
  "targetPaths": ["paths or patterns to focus on"],
  "excludePaths": ["paths to avoid"],
  "successCriteria": [
    {
      "description": "What success looks like",
      "type": "quantitative|qualitative",
      "metric": "optional metric name",
      "target": 0.9,
      "comparison": "gt|gte|lt|lte|eq"
    }
  ],
  "suggestedMetrics": ["tests", "performance", "coverage"],
  "confidence": 0.0-1.0,
  "warnings": ["any concerns"],
  "suggestions": ["helpful suggestions"]
}

Respond with ONLY the JSON object.`;

export interface GoalParserOptions {
  logger?: Logger;
}

export class GoalParser {
  private readonly llm: LLMClient;
  private readonly logger: Logger;

  constructor(llm: LLMClient, options: GoalParserOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('goal-parser');
  }

  /**
   * Parse a natural language goal into a structured Goal object
   */
  async parse(input: GoalParseInput): Promise<GoalParseResult> {
    this.logger.debug('Parsing goal', { prompt: input.prompt });

    const fileList = input.existingFiles?.slice(0, 50).join(', ') || 'not provided';

    const userPrompt = GOAL_PARSE_USER_PROMPT
      .replace('{{prompt}}', input.prompt)
      .replace('{{buildCommand}}', input.buildCommand || 'npm run build')
      .replace('{{testCommand}}', input.testCommand || 'npm test')
      .replace('{{fileList}}', fileList);

    const response = await this.llm.ask(userPrompt, GOAL_PARSE_SYSTEM_PROMPT);

    // Extract JSON from response
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Failed to parse goal: No JSON in response');
    }

    const parsed = JSON.parse(jsonMatch[0]) as ParsedGoalResponse;

    // Build the Goal object
    const goal: Goal = {
      id: randomUUID(),
      originalPrompt: input.prompt,
      type: this.validateGoalType(parsed.type),
      summary: parsed.summary || input.prompt.slice(0, 100),
      description: parsed.description || input.prompt,
      scope: this.validateScope(parsed.scope),
      priority: this.validatePriority(parsed.priority),
      targetPaths: parsed.targetPaths,
      excludePaths: parsed.excludePaths,
      successCriteria: this.buildSuccessCriteria(parsed.successCriteria),
      metrics: this.buildMetrics(parsed.suggestedMetrics),
      constraints: [],
      createdAt: Date.now(),
    };

    this.logger.info('Goal parsed successfully', {
      goalId: goal.id,
      type: goal.type,
      scope: goal.scope,
    });

    return {
      goal,
      confidence: parsed.confidence ?? 0.7,
      warnings: parsed.warnings,
      suggestions: parsed.suggestions,
    };
  }

  /**
   * Quick parse without LLM - uses heuristics for simple goals
   */
  parseSimple(prompt: string): Goal {
    const type = this.inferType(prompt);
    const scope = this.inferScope(prompt);

    return {
      id: randomUUID(),
      originalPrompt: prompt,
      type,
      summary: prompt.slice(0, 100),
      description: prompt,
      scope,
      priority: 'medium',
      successCriteria: [
        {
          description: 'Changes compile without errors',
          type: 'quantitative',
          metric: 'build',
          target: 1,
          comparison: 'eq',
        },
        {
          description: 'All tests pass',
          type: 'quantitative',
          metric: 'tests',
          target: 1,
          comparison: 'eq',
        },
      ],
      metrics: [{ name: 'tests', type: 'tests', weight: 1 }],
      constraints: [],
      createdAt: Date.now(),
    };
  }

  private validateGoalType(type: string | undefined): GoalType {
    const validTypes: GoalType[] = ['improve', 'fix', 'add', 'refactor', 'optimize'];
    if (type && validTypes.includes(type as GoalType)) {
      return type as GoalType;
    }
    return 'improve';
  }

  private validateScope(scope: string | undefined): GoalScope {
    const validScopes: GoalScope[] = ['file', 'module', 'feature', 'global'];
    if (scope && validScopes.includes(scope as GoalScope)) {
      return scope as GoalScope;
    }
    return 'module';
  }

  private validatePriority(priority: string | undefined): GoalPriority {
    const validPriorities: GoalPriority[] = ['low', 'medium', 'high', 'critical'];
    if (priority && validPriorities.includes(priority as GoalPriority)) {
      return priority as GoalPriority;
    }
    return 'medium';
  }

  private buildSuccessCriteria(
    criteria: ParsedSuccessCriterion[] | undefined
  ): SuccessCriterion[] {
    if (!criteria || criteria.length === 0) {
      return [
        {
          description: 'Changes compile without errors',
          type: 'quantitative',
        },
        {
          description: 'All existing tests pass',
          type: 'quantitative',
        },
      ];
    }

    return criteria.map((c) => ({
      description: c.description,
      type: c.type || 'qualitative',
      metric: c.metric,
      target: c.target,
      comparison: c.comparison,
    }));
  }

  private buildMetrics(suggested: string[] | undefined) {
    const metricMap: Record<string, { type: string; weight: number }> = {
      tests: { type: 'tests', weight: 0.4 },
      coverage: { type: 'coverage', weight: 0.2 },
      performance: { type: 'performance', weight: 0.2 },
      'bundle-size': { type: 'bundle-size', weight: 0.1 },
      'code-quality': { type: 'llm-judge', weight: 0.1 },
    };

    const metrics = suggested || ['tests'];
    return metrics
      .filter((m) => metricMap[m])
      .map((m) => ({
        name: m,
        type: metricMap[m]!.type as 'tests' | 'coverage' | 'performance' | 'bundle-size' | 'llm-judge',
        weight: metricMap[m]!.weight,
      }));
  }

  private inferType(prompt: string): GoalType {
    const lower = prompt.toLowerCase();

    if (lower.includes('fix') || lower.includes('bug') || lower.includes('error')) {
      return 'fix';
    }
    if (lower.includes('add') || lower.includes('create') || lower.includes('implement')) {
      return 'add';
    }
    if (lower.includes('refactor') || lower.includes('restructure') || lower.includes('clean')) {
      return 'refactor';
    }
    if (lower.includes('optimize') || lower.includes('faster') || lower.includes('performance')) {
      return 'optimize';
    }
    return 'improve';
  }

  private inferScope(prompt: string): GoalScope {
    const lower = prompt.toLowerCase();

    if (lower.includes('all') || lower.includes('entire') || lower.includes('codebase')) {
      return 'global';
    }
    if (lower.includes('feature') || lower.includes('system')) {
      return 'feature';
    }
    if (lower.includes('file')) {
      return 'file';
    }
    return 'module';
  }
}

// Internal types for parsing
interface ParsedSuccessCriterion {
  description: string;
  type?: 'quantitative' | 'qualitative';
  metric?: string;
  target?: number;
  comparison?: 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
}

interface ParsedGoalResponse {
  type?: string;
  summary?: string;
  description?: string;
  scope?: string;
  priority?: string;
  targetPaths?: string[];
  excludePaths?: string[];
  successCriteria?: ParsedSuccessCriterion[];
  suggestedMetrics?: string[];
  confidence?: number;
  warnings?: string[];
  suggestions?: string[];
}

/**
 * Factory function
 */
export function createGoalParser(llm: LLMClient, options?: GoalParserOptions): GoalParser {
  return new GoalParser(llm, options);
}
