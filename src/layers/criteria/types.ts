/**
 * Criteria Types
 * Defines acceptance criteria for goal evaluation
 */

import type { UUID } from '../../core/types.js';

/**
 * How the criterion is evaluated
 */
export type CriterionType =
  | 'functional'    // Can be tested with code (e.g., "page renders products")
  | 'performance'   // Measurable metric (e.g., "loads in < 2s")
  | 'quality'       // LLM-judged (e.g., "code is readable")
  | 'custom';       // User-defined test command

/**
 * Criterion priority
 */
export type CriterionPriority =
  | 'required'      // Must pass for experiment to succeed
  | 'bonus';        // Adds to score but not required

/**
 * A single acceptance criterion
 */
export interface Criterion {
  id: UUID;
  description: string;
  type: CriterionType;
  priority: CriterionPriority;
  weight: number;           // 0-1, used for scoring

  // For functional criteria - the test to run
  testCode?: string;
  testFile?: string;

  // For performance criteria
  metric?: string;          // e.g., "loadTime", "bundleSize"
  threshold?: number;       // e.g., 2000 (ms)
  comparison?: 'lt' | 'gt' | 'eq' | 'lte' | 'gte';

  // For quality criteria (LLM-judged)
  judgingPrompt?: string;   // Prompt for LLM to evaluate

  // For custom criteria
  command?: string;         // Custom command to run
}

/**
 * Result of evaluating a single criterion
 */
export interface CriterionResult {
  criterionId: UUID;
  passed: boolean;
  score: number;            // 0-1
  details: string;          // Human-readable explanation
  error?: string;           // If evaluation failed
}

/**
 * Scoring mode selected by user
 */
export type ScoringMode = 'subjective' | 'objective' | 'hybrid';

/**
 * Complete criteria configuration for a goal
 */
export interface CriteriaConfig {
  goalId: UUID;
  mode: ScoringMode;
  criteria: Criterion[];

  // Auto-included baseline checks
  requireBuildPass: boolean;
  requireExistingTestsPass: boolean;

  // Minimum score to consider experiment successful
  minScore: number;

  createdAt: number;
}

/**
 * LLM-proposed criterion (before user approval)
 */
export interface ProposedCriterion {
  description: string;
  type: CriterionType;
  priority: CriterionPriority;
  rationale: string;        // Why this criterion matters
  testable: boolean;        // Can we generate a test for this?
  suggestedTest?: string;   // Suggested test approach
}

/**
 * User's selection from proposed criteria
 */
export interface CriteriaSelection {
  accepted: number[];       // Indices of accepted criteria
  rejected: number[];       // Indices of rejected criteria
  custom: string[];         // User-added criteria descriptions
}

/**
 * Generated test for a criterion
 */
export interface GeneratedTest {
  criterionId: UUID;
  testCode: string;
  testFile: string;
  language: string;
  framework: string;        // e.g., "vitest", "jest", "playwright"
  verified: boolean;        // Has it been verified to work?
  verificationResult?: {
    ranSuccessfully: boolean;
    passesOnBaseline: boolean;  // Should be false for new functionality
    error?: string;
  };
}
