/**
 * Reflection & Decision Making
 * LLM-driven evaluation of experiments and decision making
 */

import type { LLMClient } from '../../llm/types.js';
import type { Goal } from '../goal/types.js';
import type { FileChange } from '../../core/types.js';
import type { EvaluationResult } from '../evaluation/types.js';
import type { RegressionReport } from '../baseline/types.js';
import { componentLogger } from '../../core/logger.js';

const logger = componentLogger('reflection');

/**
 * Summary of a completed experiment for cross-experiment learning
 */
export interface ExperimentSummary {
  experimentNumber: number;
  approach: string;
  changesDescription: string;
  buildSucceeded: boolean;
  testsSucceeded: boolean;
  regressions: boolean;
  score: number;
  strengths: string[];
  weaknesses: string[];
  whatWouldImprove: string;
}

/**
 * Result of LLM reflection on an experiment
 */
export interface ReflectionResult {
  /** Overall assessment */
  assessment: string;

  /** Does the experiment fully meet the goal? */
  goalMet: boolean;

  /** Score out of 100 */
  confidenceScore: number;

  /** What's working well */
  strengths: string[];

  /** What's not working or could be better */
  weaknesses: string[];

  /** Should we try another approach? */
  shouldTryAnother: boolean;

  /** Why try another (or why satisfied) */
  reasoning: string;

  /** What would the LLM try differently next time */
  nextApproachIdea?: string;

  /** High-level summary for future experiments */
  summary: ExperimentSummary;
}

/**
 * Result of LLM selecting the best experiment
 */
export interface SelectionResult {
  /** Which experiment is best (1-indexed) */
  bestExperimentNumber: number;

  /** Why this one is best */
  reasoning: string;

  /** Confidence in selection (0-100) */
  confidence: number;

  /** Any concerns about the selection */
  concerns?: string[];

  /** Does the LLM want to continue experimenting? */
  wantsToContinue: boolean;

  /** Why it wants to continue (if applicable) */
  continueReason?: string;
}

const REFLECTION_PROMPT = `You are evaluating the results of a code generation experiment.

## Original Goal
{{goal}}

## Success Criteria
{{criteria}}

## Experiment #{{experimentNumber}} Results

### Changes Made
{{changes}}

### Build Result
{{buildResult}}

### Test Result
{{testResult}}

### Regression Check
{{regressionResult}}

### Evaluation Score
{{score}}/100

## Previous Experiments (for context)
{{previousExperiments}}

---

Now reflect on this experiment. Be honest and critical.

Respond with JSON:
{
  "assessment": "Overall assessment of how well this experiment achieved the goal",
  "goalMet": true/false,
  "confidenceScore": 0-100,
  "strengths": ["What's working well..."],
  "weaknesses": ["What's not working or could be better..."],
  "shouldTryAnother": true/false,
  "reasoning": "Why you want to try another approach OR why you're satisfied",
  "nextApproachIdea": "If trying another, what would you do differently?",
  "summary": {
    "approach": "Brief description of the approach taken",
    "changesDescription": "What files/functionality were changed",
    "strengths": ["Key strengths"],
    "weaknesses": ["Key weaknesses"],
    "whatWouldImprove": "What single thing would most improve this"
  }
}

Be thoughtful:
- Don't be satisfied with code that just "works" if it could be better
- But also don't endlessly iterate if the goal is met well
- Consider: Is this code you'd be proud to ship?
- Consider: Are there edge cases or improvements worth exploring?`;

const SELECTION_PROMPT = `You need to select the BEST experiment from the ones completed.

## Original Goal
{{goal}}

## Success Criteria
{{criteria}}

## Completed Experiments

{{experiments}}

---

Select the best experiment. Consider:
1. Which one best achieves the goal?
2. Which has the cleanest, most maintainable code?
3. Which has the fewest issues/regressions?
4. Which would you be most confident deploying?

Also decide: Would more experimentation likely produce a better result?

Respond with JSON:
{
  "bestExperimentNumber": 1-N,
  "reasoning": "Why this experiment is the best choice",
  "confidence": 0-100,
  "concerns": ["Any concerns about this selection..."],
  "wantsToContinue": true/false,
  "continueReason": "If true, why do you think more experimentation would help?"
}`;

/**
 * Have the LLM reflect on an experiment's results
 */
export async function reflectOnExperiment(
  llm: LLMClient,
  goal: Goal,
  experimentNumber: number,
  changes: FileChange[],
  buildSucceeded: boolean,
  buildOutput: string,
  testSucceeded: boolean,
  testOutput: string,
  regressionReport: RegressionReport | undefined,
  score: number,
  previousSummaries: ExperimentSummary[]
): Promise<ReflectionResult> {
  logger.info('Reflecting on experiment', { experimentNumber, score });

  // Format changes for prompt
  const changesStr = changes.length > 0
    ? changes.map(c => `- **${c.path}** (${c.type}): ${c.content?.split('\n').length ?? 0} lines`).join('\n')
    : 'No changes made';

  // Format build result
  const buildResultStr = buildSucceeded
    ? '✅ Build succeeded'
    : `❌ Build failed:\n\`\`\`\n${buildOutput.slice(0, 1000)}\n\`\`\``;

  // Format test result
  const testResultStr = testSucceeded
    ? '✅ Tests passed'
    : `❌ Tests failed:\n\`\`\`\n${testOutput.slice(0, 1000)}\n\`\`\``;

  // Format regression result
  let regressionStr = 'Not checked';
  if (regressionReport) {
    regressionStr = regressionReport.hasRegressions
      ? `❌ Regressions detected:\n${regressionReport.regressions.map(r => `- [${r.type}] ${r.description}`).join('\n')}`
      : '✅ No regressions';
  }

  // Format previous experiments
  const prevExpStr = previousSummaries.length > 0
    ? previousSummaries.map((s, i) =>
        `### Experiment #${s.experimentNumber}\n` +
        `- Approach: ${s.approach}\n` +
        `- Score: ${s.score}/100\n` +
        `- Strengths: ${s.strengths.join(', ')}\n` +
        `- Weaknesses: ${s.weaknesses.join(', ')}`
      ).join('\n\n')
    : 'This is the first experiment.';

  const prompt = REFLECTION_PROMPT
    .replace('{{goal}}', `${goal.summary}\n\n${goal.description}`)
    .replace('{{criteria}}', goal.successCriteria.map(c => `- ${c.description}`).join('\n'))
    .replace('{{experimentNumber}}', String(experimentNumber))
    .replace('{{changes}}', changesStr)
    .replace('{{buildResult}}', buildResultStr)
    .replace('{{testResult}}', testResultStr)
    .replace('{{regressionResult}}', regressionStr)
    .replace('{{score}}', String(Math.round(score * 100)))
    .replace('{{previousExperiments}}', prevExpStr);

  const response = await llm.ask(prompt, 'You are a thoughtful code reviewer reflecting on experiment results. Be honest and critical.');

  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');

    const parsed = JSON.parse(jsonMatch[0]);

    return {
      assessment: parsed.assessment || 'No assessment provided',
      goalMet: Boolean(parsed.goalMet),
      confidenceScore: Number(parsed.confidenceScore) || 0,
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
      weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
      shouldTryAnother: Boolean(parsed.shouldTryAnother),
      reasoning: parsed.reasoning || '',
      nextApproachIdea: parsed.nextApproachIdea,
      summary: {
        experimentNumber,
        approach: parsed.summary?.approach || 'Unknown approach',
        changesDescription: parsed.summary?.changesDescription || changesStr,
        buildSucceeded,
        testsSucceeded: testSucceeded,
        regressions: regressionReport?.hasRegressions ?? false,
        score: Math.round(score * 100),
        strengths: parsed.summary?.strengths || parsed.strengths || [],
        weaknesses: parsed.summary?.weaknesses || parsed.weaknesses || [],
        whatWouldImprove: parsed.summary?.whatWouldImprove || '',
      },
    };
  } catch (error) {
    logger.warn('Failed to parse reflection response', { error });

    // Return a default reflection
    return {
      assessment: 'Unable to parse reflection',
      goalMet: score >= 0.7 && buildSucceeded && testSucceeded,
      confidenceScore: Math.round(score * 100),
      strengths: buildSucceeded ? ['Code builds successfully'] : [],
      weaknesses: !buildSucceeded ? ['Build failed'] : (!testSucceeded ? ['Tests failed'] : []),
      shouldTryAnother: score < 0.8,
      reasoning: score < 0.8 ? 'Score below threshold, should try to improve' : 'Score acceptable',
      summary: {
        experimentNumber,
        approach: 'Unable to determine approach',
        changesDescription: changesStr,
        buildSucceeded,
        testsSucceeded: testSucceeded,
        regressions: regressionReport?.hasRegressions ?? false,
        score: Math.round(score * 100),
        strengths: [],
        weaknesses: [],
        whatWouldImprove: '',
      },
    };
  }
}

/**
 * Have the LLM select the best experiment
 */
export async function selectBestExperiment(
  llm: LLMClient,
  goal: Goal,
  summaries: ExperimentSummary[]
): Promise<SelectionResult> {
  logger.info('Selecting best experiment', { count: summaries.length });

  if (summaries.length === 0) {
    return {
      bestExperimentNumber: 0,
      reasoning: 'No experiments completed',
      confidence: 0,
      wantsToContinue: true,
      continueReason: 'No successful experiments yet',
    };
  }

  if (summaries.length === 1) {
    const only = summaries[0];
    return {
      bestExperimentNumber: only.experimentNumber,
      reasoning: 'Only one experiment completed',
      confidence: only.score,
      wantsToContinue: only.score < 70,
      continueReason: only.score < 70 ? 'Score is below acceptable threshold' : undefined,
    };
  }

  // Format experiments for prompt
  const experimentsStr = summaries.map(s =>
    `## Experiment #${s.experimentNumber}\n` +
    `- **Approach**: ${s.approach}\n` +
    `- **Changes**: ${s.changesDescription}\n` +
    `- **Build**: ${s.buildSucceeded ? '✅' : '❌'}\n` +
    `- **Tests**: ${s.testsSucceeded ? '✅' : '❌'}\n` +
    `- **Regressions**: ${s.regressions ? '❌ Yes' : '✅ None'}\n` +
    `- **Score**: ${s.score}/100\n` +
    `- **Strengths**: ${s.strengths.join(', ') || 'None noted'}\n` +
    `- **Weaknesses**: ${s.weaknesses.join(', ') || 'None noted'}\n` +
    `- **Would improve**: ${s.whatWouldImprove || 'N/A'}`
  ).join('\n\n');

  const prompt = SELECTION_PROMPT
    .replace('{{goal}}', `${goal.summary}\n\n${goal.description}`)
    .replace('{{criteria}}', goal.successCriteria.map(c => `- ${c.description}`).join('\n'))
    .replace('{{experiments}}', experimentsStr);

  const response = await llm.ask(prompt, 'You are selecting the best code experiment. Be decisive but explain your reasoning.');

  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');

    const parsed = JSON.parse(jsonMatch[0]);

    return {
      bestExperimentNumber: Number(parsed.bestExperimentNumber) || 1,
      reasoning: parsed.reasoning || 'No reasoning provided',
      confidence: Number(parsed.confidence) || 50,
      concerns: Array.isArray(parsed.concerns) ? parsed.concerns : undefined,
      wantsToContinue: Boolean(parsed.wantsToContinue),
      continueReason: parsed.continueReason,
    };
  } catch (error) {
    logger.warn('Failed to parse selection response', { error });

    // Fall back to highest score
    const best = summaries.reduce((a, b) => a.score > b.score ? a : b);
    return {
      bestExperimentNumber: best.experimentNumber,
      reasoning: 'Selected highest scoring experiment (fallback)',
      confidence: best.score,
      wantsToContinue: best.score < 70,
      continueReason: best.score < 70 ? 'Best score is below threshold' : undefined,
    };
  }
}

/**
 * Format experiment summaries for context in next experiment
 */
export function formatSummariesForContext(summaries: ExperimentSummary[]): string {
  if (summaries.length === 0) {
    return '';
  }

  const lines = [
    '## Previous Experiments (DO NOT repeat these approaches)',
    '',
  ];

  for (const s of summaries) {
    lines.push(`### Experiment #${s.experimentNumber} (Score: ${s.score}/100)`);
    lines.push(`**Approach**: ${s.approach}`);
    lines.push(`**Result**: Build ${s.buildSucceeded ? '✅' : '❌'} | Tests ${s.testsSucceeded ? '✅' : '❌'} | Regressions ${s.regressions ? '❌' : '✅'}`);

    if (s.weaknesses.length > 0) {
      lines.push(`**Why it didn't fully succeed**: ${s.weaknesses.join('; ')}`);
    }
    if (s.whatWouldImprove) {
      lines.push(`**Suggested improvement**: ${s.whatWouldImprove}`);
    }
    lines.push('');
  }

  lines.push('**Important**: Try a DIFFERENT approach than the ones above. Learn from their weaknesses.');
  lines.push('');

  return lines.join('\n');
}
