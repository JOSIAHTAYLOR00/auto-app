/**
 * Experiment Feedback Types
 * Captures what was tried, what failed, and why
 */

import type { FileChange, UUID } from '../../core/types.js';

/**
 * Why an experiment failed
 */
export type FailureReason =
  | 'build_error'
  | 'test_failure'
  | 'regression'
  | 'criteria_not_met'
  | 'parse_error'
  | 'timeout'
  | 'unknown';

/**
 * Feedback from a single experiment attempt
 */
export interface ExperimentFeedback {
  /** Which generation this was */
  generation: number;

  /** What changes were attempted */
  changes: FileChange[];

  /** Whether it succeeded */
  success: boolean;

  /** Score achieved (0-1) */
  score: number;

  /** Primary reason for failure */
  failureReason?: FailureReason;

  /** Build output if build failed */
  buildError?: string;

  /** Test output if tests failed */
  testError?: string;

  /** Which tests failed */
  failedTests?: string[];

  /** Which criteria were not met */
  failedCriteria?: Array<{
    description: string;
    reason: string;
  }>;

  /** Regression report if regressions were detected */
  regressionReport?: string;

  /** LLM's explanation of what it tried */
  approach?: string;

  /** Any warnings or partial successes */
  notes?: string[];
}

/**
 * Summary of all previous attempts for the LLM
 */
export interface LearningContext {
  /** Total attempts so far */
  totalAttempts: number;

  /** All previous feedback */
  attempts: ExperimentFeedback[];

  /** Patterns in failures (extracted) */
  failurePatterns: string[];

  /** Approaches that have been tried */
  triedApproaches: string[];

  /** Specific errors that keep occurring */
  recurringErrors: string[];
}

/**
 * Build learning context from experiment history
 */
export function buildLearningContext(
  feedbacks: ExperimentFeedback[]
): LearningContext {
  const failurePatterns: string[] = [];
  const triedApproaches: string[] = [];
  const recurringErrors: Map<string, number> = new Map();

  for (const fb of feedbacks) {
    // Track approaches
    if (fb.approach) {
      triedApproaches.push(fb.approach);
    }

    // Track build errors
    if (fb.buildError) {
      const errorKey = extractErrorKey(fb.buildError);
      recurringErrors.set(errorKey, (recurringErrors.get(errorKey) || 0) + 1);
    }

    // Track test failures
    if (fb.testError) {
      const errorKey = extractErrorKey(fb.testError);
      recurringErrors.set(errorKey, (recurringErrors.get(errorKey) || 0) + 1);
    }

    // Track failure patterns
    if (!fb.success) {
      const pattern = describeFailure(fb);
      if (pattern && !failurePatterns.includes(pattern)) {
        failurePatterns.push(pattern);
      }
    }
  }

  // Find truly recurring errors (appeared 2+ times)
  const recurring = Array.from(recurringErrors.entries())
    .filter(([_, count]) => count >= 2)
    .map(([error]) => error);

  return {
    totalAttempts: feedbacks.length,
    attempts: feedbacks,
    failurePatterns,
    triedApproaches,
    recurringErrors: recurring,
  };
}

/**
 * Format learning context for inclusion in prompt
 */
export function formatLearningContext(context: LearningContext): string {
  if (context.totalAttempts === 0) {
    return '';
  }

  const sections: string[] = [];

  sections.push(`## Previous Attempts (${context.totalAttempts} so far)\n`);

  // Summarize each attempt
  for (const attempt of context.attempts.slice(-5)) { // Last 5 attempts
    const status = attempt.success ? '✓' : '✗';
    const score = (attempt.score * 100).toFixed(0);

    let summary = `### Attempt ${attempt.generation} ${status} (${score}%)\n`;

    if (attempt.approach) {
      summary += `**Approach:** ${attempt.approach}\n`;
    }

    if (attempt.changes.length > 0) {
      summary += `**Files changed:** ${attempt.changes.map(c => c.path).join(', ')}\n`;
    }

    if (attempt.buildError) {
      summary += `**Build Error:**\n\`\`\`\n${truncate(attempt.buildError, 500)}\n\`\`\`\n`;
    }

    if (attempt.testError) {
      summary += `**Test Error:**\n\`\`\`\n${truncate(attempt.testError, 500)}\n\`\`\`\n`;
    }

    if (attempt.failedTests && attempt.failedTests.length > 0) {
      summary += `**Failed Tests:** ${attempt.failedTests.join(', ')}\n`;
    }

    if (attempt.failedCriteria && attempt.failedCriteria.length > 0) {
      summary += `**Failed Criteria:**\n`;
      for (const fc of attempt.failedCriteria) {
        summary += `  - ${fc.description}: ${fc.reason}\n`;
      }
    }

    if (attempt.regressionReport) {
      summary += `**Regressions Detected:**\n${attempt.regressionReport}\n`;
    }

    sections.push(summary);
  }

  // Add patterns if any
  if (context.recurringErrors.length > 0) {
    sections.push(`## Recurring Errors (fix these!)\n`);
    for (const error of context.recurringErrors) {
      sections.push(`- ${error}`);
    }
    sections.push('');
  }

  if (context.failurePatterns.length > 0) {
    sections.push(`## What's Not Working\n`);
    for (const pattern of context.failurePatterns) {
      sections.push(`- ${pattern}`);
    }
    sections.push('');
  }

  // Check for regressions in recent attempts
  const hasRegressions = context.attempts.some(a => a.failureReason === 'regression');

  // Instructions for LLM
  sections.push(`## Instructions for This Attempt\n`);
  sections.push(`Based on the failures above:`);
  sections.push(`1. DO NOT repeat the same approach that already failed`);
  sections.push(`2. Address the specific errors shown above`);
  sections.push(`3. Try a DIFFERENT strategy if previous ones aren't working`);
  sections.push(`4. If the same error keeps occurring, fix the root cause`);
  if (hasRegressions) {
    sections.push(`5. **CRITICAL: Do NOT break existing functionality. Previous changes caused regressions.**`);
    sections.push(`   - Make sure all existing tests still pass`);
    sections.push(`   - Do not remove or modify code that other parts depend on`);
  }
  sections.push('');

  return sections.join('\n');
}

/**
 * Extract a key identifier from an error message
 */
function extractErrorKey(error: string): string {
  // Try to extract the core error message
  const lines = error.split('\n').filter(l => l.trim());

  // Look for common patterns
  for (const line of lines.slice(0, 5)) {
    // TypeScript/build errors
    if (line.includes('error TS')) {
      const match = line.match(/error TS\d+: .+/);
      if (match) return match[0].slice(0, 100);
    }

    // Module not found
    if (line.includes('Cannot find module')) {
      const match = line.match(/Cannot find module '[^']+'/);
      if (match) return match[0];
    }

    // Test assertion errors
    if (line.includes('AssertionError') || line.includes('expect(')) {
      return line.slice(0, 100);
    }

    // Generic error
    if (line.includes('Error:')) {
      return line.slice(0, 100);
    }
  }

  return lines[0]?.slice(0, 100) || 'Unknown error';
}

/**
 * Describe why an experiment failed
 */
function describeFailure(feedback: ExperimentFeedback): string {
  switch (feedback.failureReason) {
    case 'build_error':
      return 'Build fails - check imports, syntax, and type errors';
    case 'test_failure':
      return 'Tests fail - implementation doesn\'t match expected behavior';
    case 'regression':
      return 'REGRESSIONS DETECTED - changes broke previously working functionality';
    case 'criteria_not_met':
      if (feedback.failedCriteria && feedback.failedCriteria.length > 0) {
        return `Criteria not met: ${feedback.failedCriteria[0]?.description}`;
      }
      return 'Acceptance criteria not satisfied';
    case 'parse_error':
      return 'Response format was invalid';
    case 'timeout':
      return 'Operation timed out';
    default:
      return '';
  }
}

/**
 * Truncate text to max length
 */
function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + '... (truncated)';
}
