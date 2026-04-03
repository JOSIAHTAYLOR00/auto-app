/**
 * Core type definitions for ASEF
 * These types are shared across all layers of the framework
 */

// ============================================================================
// Basic Types
// ============================================================================

export type UUID = string;

export type Timestamp = number;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

// ============================================================================
// Goal Types
// ============================================================================

export interface Goal {
  id: UUID;
  description: string;
  type: GoalType;
  metrics: MetricDefinition[];
  constraints: Constraint[];
  context?: GoalContext;
  createdAt: Timestamp;
}

export type GoalType =
  | 'create' // Build something from scratch
  | 'improve' // Enhance existing functionality
  | 'fix' // Fix a bug or issue
  | 'refactor' // Restructure without changing behavior
  | 'optimize'; // Improve performance

export interface GoalContext {
  targetFiles?: string[];
  relatedCode?: string[];
  additionalInstructions?: string;
}

// ============================================================================
// Metric Types
// ============================================================================

export interface MetricDefinition {
  name: string;
  type: MetricType;
  weight: number;
  config?: Record<string, JsonValue>;
}

export type MetricType =
  | 'tests' // Test pass rate
  | 'coverage' // Code coverage
  | 'performance' // Execution time, memory, etc.
  | 'bundle-size' // Build output size
  | 'llm-judge' // LLM-based evaluation
  | 'custom'; // User-defined metric

export interface MetricResult {
  name: string;
  type: MetricType;
  score: number; // Normalized 0-1
  rawValue: number | string;
  details?: Record<string, JsonValue>;
}

// ============================================================================
// Constraint Types
// ============================================================================

export interface Constraint {
  type: ConstraintType;
  value: string | number | boolean;
  description?: string;
}

export type ConstraintType =
  | 'max-file-changes'
  | 'forbidden-paths'
  | 'require-tests'
  | 'max-time'
  | 'preserve-behavior';

// ============================================================================
// Experiment Types
// ============================================================================

export interface Experiment {
  id: UUID;
  goalId: UUID;
  generation: number;
  parentId?: UUID;
  status: ExperimentStatus;
  branch?: string;
  changes: FileChange[];
  evaluation?: EvaluationResult;
  startedAt: Timestamp;
  completedAt?: Timestamp;
  metadata?: Record<string, JsonValue>;
}

export type ExperimentStatus =
  | 'pending'
  | 'generating'
  | 'executing'
  | 'evaluating'
  | 'completed'
  | 'failed'
  | 'discarded';

export interface FileChange {
  path: string;
  type: 'create' | 'modify' | 'delete';
  content?: string;
  diff?: string;
}

// ============================================================================
// Evaluation Types
// ============================================================================

export interface EvaluationResult {
  experimentId: UUID;
  score: number; // Aggregate score 0-1
  metrics: MetricResult[];
  passed: boolean;
  baseline?: BaselineComparison;
  evaluatedAt: Timestamp;
}

export interface BaselineComparison {
  baselineBranch: string;
  baselineScore: number;
  improvement: number; // Percentage improvement
  regressions: string[];
}

// ============================================================================
// Plan Types
// ============================================================================

export interface Plan {
  id: UUID;
  goalId: UUID;
  tasks: Task[];
  status: PlanStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type PlanStatus = 'draft' | 'approved' | 'executing' | 'completed' | 'failed';

export interface Task {
  id: UUID;
  description: string;
  type: TaskType;
  dependencies: UUID[];
  status: TaskStatus;
  result?: TaskResult;
}

export type TaskType = 'analyze' | 'generate' | 'execute' | 'evaluate' | 'decide';

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export interface TaskResult {
  success: boolean;
  output?: JsonValue;
  error?: string;
  duration: number;
}

// ============================================================================
// Execution Types
// ============================================================================

export interface ExecutionContext {
  workDir: string;
  branch?: string;
  env?: Record<string, string>;
  timeout?: number;
}

export interface ExecutionResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  duration: number;
}

export interface CommandSpec {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  timeout?: number;
}

// ============================================================================
// Isolation Types
// ============================================================================

export type IsolationStrategy = 'git-branch' | 'clone' | 'docker';

// ============================================================================
// Memory Types
// ============================================================================

export interface MemoryEntry {
  id: UUID;
  type: MemoryType;
  content: JsonValue;
  embedding?: number[];
  tags: string[];
  createdAt: Timestamp;
  accessedAt: Timestamp;
  relevanceScore?: number;
}

export type MemoryType = 'episodic' | 'semantic' | 'procedural';

export interface ExperimentMemory {
  experimentId: UUID;
  goalDescription: string;
  changes: FileChange[];
  score: number;
  success: boolean;
  learnings?: string[];
}

// ============================================================================
// Selection Types
// ============================================================================

export interface SelectionResult {
  selected: Experiment[];
  discarded: Experiment[];
  reason: string;
  diversity?: number;
}

export interface RankingCriteria {
  primaryMetric?: string;
  weights?: Record<string, number>;
  diversityWeight?: number;
}

// ============================================================================
// Event Types
// ============================================================================

export type ASEFEvent =
  | { type: 'goal:created'; payload: Goal }
  | { type: 'experiment:started'; payload: { experimentId: UUID; goalId: UUID } }
  | { type: 'experiment:completed'; payload: { experimentId: UUID; result: EvaluationResult } }
  | { type: 'experiment:failed'; payload: { experimentId: UUID; error: string } }
  | { type: 'generation:completed'; payload: { experimentId: UUID; changes: FileChange[] } }
  | { type: 'evaluation:completed'; payload: { experimentId: UUID; result: EvaluationResult } }
  | { type: 'selection:completed'; payload: SelectionResult }
  | { type: 'loop:iteration'; payload: { generation: number; bestScore: number } }
  | { type: 'loop:completed'; payload: { totalGenerations: number; finalScore: number } };

export type EventHandler = (event: ASEFEvent) => void | Promise<void>;

// ============================================================================
// Provider Types
// ============================================================================

export type LLMProviderName = 'openrouter' | 'anthropic' | 'openai' | 'ollama';

// ============================================================================
// Utility Types
// ============================================================================

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}
