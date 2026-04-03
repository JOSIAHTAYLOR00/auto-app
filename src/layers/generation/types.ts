/**
 * Generation Layer Types
 * Defines types for code generation and file modifications
 */

import type { UUID, FileChange } from '../../core/types.js';
import type { Goal } from '../goal/types.js';
import type { ExperimentFeedback } from './feedback.js';
import type { CodebaseAnalysis } from '../analysis/types.js';

/**
 * A request to generate code changes
 */
export interface GenerationRequest {
  goal: Goal;
  projectRoot: string;
  context: GenerationContext;
  constraints?: GenerationConstraints;
}

/**
 * Context provided to the generator
 */
export interface GenerationContext {
  /** Files relevant to the goal */
  relevantFiles: FileWithContent[];

  /** Existing patterns to follow */
  patterns?: CodePattern[];

  /** Project configuration */
  projectConfig?: ProjectConfig;

  /** Previous attempts (for learning) - rich feedback */
  previousAttempts?: ExperimentFeedback[];

  /** Codebase analysis for understanding project conventions */
  codebaseAnalysis?: CodebaseAnalysis;

  /** Whether this is a fix attempt (not a fresh generation) */
  isFixAttempt?: boolean;

  /** Which fix iteration this is (1 = first attempt, 2+ = fixing previous errors) */
  fixIteration?: number;

  /** High-level context from previous experiments (for cross-experiment learning) */
  crossExperimentContext?: string;
}

/**
 * A file with its content
 */
export interface FileWithContent {
  path: string;
  content: string;
  language?: string;
}

/**
 * Code pattern to follow
 */
export interface CodePattern {
  name: string;
  description: string;
  example?: string;
}

/**
 * Project configuration for generation
 */
export interface ProjectConfig {
  language?: string;
  framework?: string;
  testFramework?: string;
  styleGuide?: string;
}

/**
 * Information about a previous generation attempt
 */
export interface PreviousAttempt {
  changes: FileChange[];
  score: number;
  feedback?: string;
}

/**
 * Constraints on generation
 */
export interface GenerationConstraints {
  maxFiles?: number;
  maxLinesPerFile?: number;
  forbiddenPaths?: string[];
  requireTests?: boolean;
  preserveSignatures?: boolean;
}

/**
 * Result of code generation
 */
export interface GenerationResult {
  id: UUID;
  goalId: UUID;
  changes: FileChange[];
  explanation: string;
  confidence: number;
  suggestedTests?: string[];
  warnings?: string[];
}

/**
 * A proposed edit to a file
 */
export interface FileEdit {
  path: string;
  type: 'create' | 'modify' | 'delete';

  /** For modifications: the original content */
  originalContent?: string;

  /** The new content (for create/modify) */
  newContent?: string;

  /** Line-by-line changes */
  hunks?: EditHunk[];
}

/**
 * A hunk of changes (like in a diff)
 */
export interface EditHunk {
  startLine: number;
  endLine: number;
  originalLines: string[];
  newLines: string[];
  context?: string;
}

/**
 * Prompt templates for generation
 */
export interface GenerationPrompts {
  system: string;
  analyze: string;
  generate: string;
  refine: string;
}
