export interface ProcessInfo {
  pid: number;
  command: string;
  startTime: number;
}

export interface LogEntry {
  timestamp: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  context?: Record<string, unknown>;
}

export interface ExperimentSummary {
  id: string;
  generation: number;
  score: number;
  passed: boolean;
  changes: Array<{ path: string; type: string }>;
  buildSuccess?: boolean;
  testsPassed?: number;
  testsTotal?: number;
}

export interface AIThought {
  timestamp: number;
  type: 'analysis' | 'generation' | 'build_error' | 'fix_attempt' | 'reflection' | 'decision' | 'learning';
  title: string;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface ExperimentLog {
  experimentId: string;
  generation: number;
  startTime: number;
  endTime?: number;
  status: 'running' | 'completed' | 'failed';
  thoughts: AIThought[];
  summary?: {
    approach?: string;
    assessment?: string;
    strengths?: string[];
    weaknesses?: string[];
    reasoning?: string;
    nextIdea?: string;
    score?: number;
    goalMet?: boolean;
  };
}

export interface UIState {
  runId: string;
  goal: string;
  startTime: number;
  status: 'running' | 'completed' | 'failed';
  currentGeneration: number;
  maxGenerations: number;
  events: ProgressEvent[];
  experiments: ExperimentSummary[];
  bestScore: number;
  bestExperimentId?: string;
  tokenUsage: { prompt: number; completion: number; total: number };
  cost: number;
  budget?: number;
  processes: ProcessInfo[];
  maxProcesses: number;
  logs: LogEntry[];
  experimentLogs: ExperimentLog[];
  branch?: string;
  baseBranch?: string;
  lastBuildSuccess?: boolean;
  lastBuildDuration?: number;
  lastTestsPassed?: number;
  lastTestsTotal?: number;
  lastTestDuration?: number;
}

export interface ProgressEvent {
  type: string;
  [key: string]: unknown;
}

export interface WebSocketMessage {
  type: string;
  payload?: unknown;
}
