/**
 * UI State Store
 * In-memory state that accumulates events for the dashboard
 */

import { EventEmitter } from 'node:events';
import type { ProgressEvent } from '../../layers/orchestration/index.js';

export interface ProcessInfo {
  pid: number;
  command: string;
  startTime: number;
  duration?: number;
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

/**
 * AI thought/dialogue entry for an experiment
 */
export interface AIThought {
  timestamp: number;
  type: 'analysis' | 'generation' | 'build_error' | 'fix_attempt' | 'reflection' | 'decision' | 'learning';
  title: string;
  content: string;
  metadata?: Record<string, unknown>;
}

/**
 * Complete log of AI dialogue for an experiment/generation
 */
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
  // Run info
  runId: string;
  goal: string;
  startTime: number;
  status: 'running' | 'completed' | 'failed';

  // Current experiment
  currentGeneration: number;
  maxGenerations: number;

  // Events timeline
  events: ProgressEvent[];

  // Metrics
  experiments: ExperimentSummary[];
  bestScore: number;
  bestExperimentId?: string;

  // Costs
  tokenUsage: { prompt: number; completion: number; total: number };
  cost: number;
  budget?: number;

  // Processes
  processes: ProcessInfo[];
  maxProcesses: number;

  // Logs
  logs: LogEntry[];

  // Experiment logs (AI thoughts per generation)
  experimentLogs: ExperimentLog[];

  // Git
  branch?: string;
  baseBranch?: string;

  // Build/test status
  lastBuildSuccess?: boolean;
  lastBuildDuration?: number;
  lastTestsPassed?: number;
  lastTestsTotal?: number;
  lastTestDuration?: number;
}

type StateEventMap = {
  update: [Partial<UIState>];
  event: [ProgressEvent];
  log: [LogEntry];
  processChange: [ProcessInfo[]];
};

class UIStateStore extends EventEmitter<StateEventMap> {
  private state: UIState;

  constructor() {
    super();
    this.state = this.createInitialState();
  }

  private createInitialState(): UIState {
    return {
      runId: '',
      goal: '',
      startTime: Date.now(),
      status: 'running',
      currentGeneration: 0,
      maxGenerations: 5,
      events: [],
      experiments: [],
      bestScore: 0,
      tokenUsage: { prompt: 0, completion: 0, total: 0 },
      cost: 0,
      processes: [],
      maxProcesses: 10,
      logs: [],
      experimentLogs: [],
    };
  }

  /**
   * Initialize state for a new run
   */
  init(options: {
    runId: string;
    goal: string;
    maxGenerations: number;
    budget?: number;
    maxProcesses?: number;
    baseBranch?: string;
  }): void {
    this.state = {
      ...this.createInitialState(),
      runId: options.runId,
      goal: options.goal,
      maxGenerations: options.maxGenerations,
      budget: options.budget,
      maxProcesses: options.maxProcesses ?? 10,
      baseBranch: options.baseBranch,
      startTime: Date.now(),
    };
    this.emit('update', this.state);
  }

  /**
   * Get current state snapshot
   */
  getState(): UIState {
    return { ...this.state };
  }

  /**
   * Handle progress event from orchestrator
   */
  handleProgressEvent(event: ProgressEvent): void {
    this.state.events.push(event);
    // MEMORY: Cap events to prevent unbounded growth
    if (this.state.events.length > 500) {
      this.state.events = this.state.events.slice(-500);
    }

    switch (event.type) {
      case 'experiment_started':
        this.state.currentGeneration = event.generation;
        this.state.branch = (event as any).branch;
        // Create new experiment log
        this.state.experimentLogs.push({
          experimentId: event.experimentId,
          generation: event.generation,
          startTime: Date.now(),
          status: 'running',
          thoughts: [{
            timestamp: Date.now(),
            type: 'analysis',
            title: `Starting Generation ${event.generation}`,
            content: `Beginning experiment ${event.experimentId.slice(0, 8)}...`,
          }],
        });
        // MEMORY: Cap experiment logs to prevent unbounded growth
        if (this.state.experimentLogs.length > 20) {
          this.state.experimentLogs = this.state.experimentLogs.slice(-20);
        }
        break;

      case 'code_generated':
        // Add thought about code generation
        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'generation',
          title: 'Code Generated',
          content: `Generated ${event.changes.length} file change(s):\n${event.changes.map(c => `• ${c.type}: ${c.path}`).join('\n')}`,
          metadata: { changes: event.changes.map(c => ({ path: c.path, type: c.type })) },
        });
        break;

      case 'build_complete':
        this.state.lastBuildSuccess = event.result.success;
        this.state.lastBuildDuration = event.result.duration;
        if (!event.result.success) {
          this.addThoughtToExperiment(event.experimentId, {
            timestamp: Date.now(),
            type: 'build_error',
            title: 'Build Failed',
            content: `Build error detected. Analyzing to determine fix...\n\n${(event.result.stderr || event.result.stdout || '').slice(0, 500)}`,
            metadata: { exitCode: event.result.exitCode },
          });
        } else {
          this.addThoughtToExperiment(event.experimentId, {
            timestamp: Date.now(),
            type: 'analysis',
            title: 'Build Succeeded',
            content: 'Code compiles successfully. Proceeding to tests...',
          });
        }
        break;

      case 'test_complete':
        this.state.lastTestsPassed = event.result.passed;
        this.state.lastTestsTotal = event.result.total;
        this.state.lastTestDuration = event.result.duration;
        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'analysis',
          title: event.result.success ? 'Tests Passed' : 'Tests Failed',
          content: `${event.result.passed}/${event.result.total} tests passing.${!event.result.success ? ' Analyzing failures...' : ''}`,
          metadata: { passed: event.result.passed, total: event.result.total },
        });
        break;

      case 'regression_check':
        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'analysis',
          title: event.hasRegressions ? 'Regressions Detected' : 'No Regressions',
          content: event.hasRegressions
            ? `Found ${event.regressionCount} regression(s). Previously working functionality is now broken.`
            : 'No regressions detected. All previously working functionality still works.',
        });
        break;

      case 'reflection_complete':
        // This is the main AI dialogue - reflection on experiment
        const reflection = event.reflection;
        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'reflection',
          title: 'Reflecting on Results',
          content: reflection.assessment,
          metadata: {
            goalMet: reflection.goalMet,
            confidenceScore: reflection.confidenceScore,
            strengths: reflection.strengths,
            weaknesses: reflection.weaknesses,
          },
        });
        // Update experiment log summary
        const expLog = this.getExperimentLog(event.experimentId);
        if (expLog) {
          expLog.summary = {
            approach: reflection.summary?.approach,
            assessment: reflection.assessment,
            strengths: reflection.strengths,
            weaknesses: reflection.weaknesses,
            reasoning: reflection.reasoning,
            nextIdea: reflection.nextApproachIdea,
            score: reflection.confidenceScore,
            goalMet: reflection.goalMet,
          };
        }
        break;

      case 'llm_satisfied':
        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'decision',
          title: 'Satisfied with Result',
          content: `I'm satisfied with this implementation.\n\nReasoning: ${event.reasoning}`,
        });
        // Mark experiment as completed
        this.completeExperimentLog(event.experimentId, 'completed');
        break;

      case 'llm_wants_another':
        // Find the current experiment and add thought
        const currentExpLog = this.state.experimentLogs.find(e => e.generation === event.generation);
        if (currentExpLog) {
          currentExpLog.thoughts.push({
            timestamp: Date.now(),
            type: 'decision',
            title: 'Want to Try Another Approach',
            content: `I think I can do better.\n\nReasoning: ${event.reasoning}\n\nNext idea: ${event.nextIdea}`,
          });
          this.completeExperimentLog(currentExpLog.experimentId, 'completed');
        }
        break;

      case 'learning_from_failure':
        // Add learning thought to current experiment
        const learningExp = this.state.experimentLogs.find(e => e.generation === event.generation);
        if (learningExp) {
          learningExp.thoughts.push({
            timestamp: Date.now(),
            type: 'learning',
            title: 'Learning from Previous Attempt',
            content: `Analyzing failure: ${event.failureReason}\n\nInsight: ${event.insight}`,
          });
        }
        break;

      case 'generation_failed':
        const failedExp = this.state.experimentLogs.find(e => e.generation === event.generation);
        if (failedExp) {
          failedExp.thoughts.push({
            timestamp: Date.now(),
            type: 'analysis',
            title: 'Generation Failed',
            content: `Could not produce working code after multiple attempts.\n\nError: ${event.error}`,
          });
          this.completeExperimentLog(failedExp.experimentId, 'failed');
        }
        break;

      case 'evaluation_complete':
        const exp: ExperimentSummary = {
          id: event.experimentId,
          generation: this.state.currentGeneration,
          score: event.result.score,
          passed: event.result.passed,
          changes: [],
          buildSuccess: this.state.lastBuildSuccess,
          testsPassed: this.state.lastTestsPassed,
          testsTotal: this.state.lastTestsTotal,
        };
        this.state.experiments.push(exp);

        if (event.result.score > this.state.bestScore) {
          this.state.bestScore = event.result.score;
          this.state.bestExperimentId = event.experimentId;
        }

        this.addThoughtToExperiment(event.experimentId, {
          timestamp: Date.now(),
          type: 'analysis',
          title: 'Evaluation Complete',
          content: `Score: ${(event.result.score * 100).toFixed(1)}%\nStatus: ${event.result.passed ? 'PASSED' : 'FAILED'}`,
          metadata: { score: event.result.score, passed: event.result.passed },
        });
        break;

      case 'selection_complete':
        if (event.selectedId) {
          this.state.bestExperimentId = event.selectedId;
          this.state.bestScore = event.score;
        }
        break;

      case 'changes_applied':
        this.state.status = 'completed';
        break;

      case 'budget_exceeded':
        this.state.cost = event.spent;
        break;

      case 'error':
        this.state.status = 'failed';
        break;
    }

    this.emit('event', event);
    this.emit('update', this.state);
  }

  /**
   * Add a thought to a specific experiment log
   */
  private addThoughtToExperiment(experimentId: string, thought: AIThought): void {
    const expLog = this.getExperimentLog(experimentId);
    if (expLog) {
      expLog.thoughts.push(thought);
      // MEMORY: Cap thoughts per experiment to prevent unbounded growth
      if (expLog.thoughts.length > 50) {
        expLog.thoughts = expLog.thoughts.slice(-50);
      }
    }
  }

  /**
   * Get experiment log by ID
   */
  private getExperimentLog(experimentId: string): ExperimentLog | undefined {
    return this.state.experimentLogs.find(e => e.experimentId === experimentId);
  }

  /**
   * Mark an experiment log as completed
   */
  private completeExperimentLog(experimentId: string, status: 'completed' | 'failed'): void {
    const expLog = this.getExperimentLog(experimentId);
    if (expLog) {
      expLog.status = status;
      expLog.endTime = Date.now();
    }
  }

  /**
   * Update token usage and cost
   */
  updateCost(tokenUsage: { prompt: number; completion: number; total: number }, cost: number): void {
    this.state.tokenUsage = tokenUsage;
    this.state.cost = cost;
    this.emit('update', { tokenUsage, cost });
  }

  /**
   * Update process list
   */
  updateProcesses(processes: ProcessInfo[]): void {
    this.state.processes = processes;
    this.emit('processChange', processes);
    this.emit('update', { processes });
  }

  /**
   * Add log entry
   */
  addLog(entry: LogEntry): void {
    this.state.logs.push(entry);
    // Keep last 1000 logs
    if (this.state.logs.length > 1000) {
      this.state.logs = this.state.logs.slice(-1000);
    }
    this.emit('log', entry);
  }

  /**
   * Mark run as complete
   */
  complete(success: boolean): void {
    this.state.status = success ? 'completed' : 'failed';
    this.emit('update', { status: this.state.status });
  }

  /**
   * Reset state for new run
   */
  reset(): void {
    this.state = this.createInitialState();
    this.emit('update', this.state);
  }
}

// Export singleton instance
export const uiState = new UIStateStore();
