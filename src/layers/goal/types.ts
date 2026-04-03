/**
 * Goal Layer Types
 * Defines structured goal schemas for the improvement system
 */

import type { UUID, Timestamp, MetricDefinition, Constraint } from '../../core/types.js';

/**
 * The type of improvement being requested
 */
export type GoalType =
  | 'improve'    // Enhance existing functionality (performance, coverage, etc.)
  | 'fix'        // Fix a bug or issue
  | 'add'        // Add new functionality
  | 'refactor'   // Restructure without changing behavior
  | 'optimize';  // Improve performance specifically

/**
 * Scope of the goal - how much of the codebase is affected
 */
export type GoalScope =
  | 'file'       // Single file
  | 'module'     // Multiple related files
  | 'feature'    // Entire feature area
  | 'global';    // Codebase-wide

/**
 * Priority level for the goal
 */
export type GoalPriority = 'low' | 'medium' | 'high' | 'critical';

/**
 * Structured goal definition
 */
export interface Goal {
  id: UUID;

  /** Original natural language description */
  originalPrompt: string;

  /** Parsed goal type */
  type: GoalType;

  /** Short summary of what needs to be done */
  summary: string;

  /** Detailed description of the goal */
  description: string;

  /** Scope of changes expected */
  scope: GoalScope;

  /** Priority level */
  priority: GoalPriority;

  /** Specific files or patterns to target */
  targetPaths?: string[];

  /** Files or patterns to exclude */
  excludePaths?: string[];

  /** Success criteria - what defines "done" */
  successCriteria: SuccessCriterion[];

  /** Metrics to evaluate against */
  metrics: MetricDefinition[];

  /** Constraints to respect */
  constraints: Constraint[];

  /** Additional context from the codebase analysis */
  context?: GoalContext;

  /** When the goal was created */
  createdAt: Timestamp;
}

/**
 * A specific criterion for success
 */
export interface SuccessCriterion {
  description: string;
  type: 'quantitative' | 'qualitative';
  metric?: string;
  target?: number;
  comparison?: 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
}

/**
 * Context gathered from analyzing the codebase
 */
export interface GoalContext {
  /** Relevant files identified */
  relevantFiles: string[];

  /** Key code snippets for context */
  codeSnippets?: CodeSnippet[];

  /** Existing patterns to follow */
  patterns?: string[];

  /** Dependencies that might be affected */
  dependencies?: string[];

  /** Test files related to the goal */
  testFiles?: string[];
}

/**
 * A code snippet for context
 */
export interface CodeSnippet {
  file: string;
  startLine: number;
  endLine: number;
  content: string;
  relevance: string;
}

/**
 * Input for goal parsing
 */
export interface GoalParseInput {
  prompt: string;
  projectRoot: string;
  existingFiles?: string[];
  buildCommand?: string;
  testCommand?: string;
}

/**
 * Result of goal parsing
 */
export interface GoalParseResult {
  goal: Goal;
  confidence: number;
  warnings?: string[];
  suggestions?: string[];
}

/**
 * Validation result
 */
export interface GoalValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}
