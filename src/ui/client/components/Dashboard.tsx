import React from 'react';
import type { UIState } from '../types';
import ExperimentPanel from './ExperimentPanel';
import ProcessMonitor from './ProcessMonitor';
import CostTracker from './CostTracker';
import ExperimentLogViewer from './ExperimentLogViewer';
import MetricsChart from './MetricsChart';
import GitStatus from './GitStatus';

interface DashboardProps {
  state: UIState;
  connected: boolean;
  onKillProcess: (pid: number) => void;
  onStop: () => void;
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function Dashboard({ state, connected, onKillProcess, onStop }: DashboardProps) {
  const elapsed = Date.now() - state.startTime;

  return (
    <div className="min-h-screen bg-gray-900 text-gray-100">
      {/* Header */}
      <header className="bg-gray-800 border-b border-gray-700 px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xl">🧬</span>
            <h1 className="text-lg font-semibold">ASEF Dashboard</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span
                className={`status-dot ${
                  state.status === 'running'
                    ? 'status-running'
                    : state.status === 'completed'
                    ? 'status-completed'
                    : 'status-failed'
                }`}
              />
              <span className="text-sm capitalize">{state.status}</span>
            </div>
            <span className="text-sm text-gray-400 font-mono">{formatDuration(elapsed)}</span>
            {!connected && (
              <span className="text-xs text-yellow-500">Reconnecting...</span>
            )}
            {state.status === 'running' && (
              <button onClick={onStop} className="btn btn-danger text-xs">
                Stop
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Goal */}
      <div className="bg-gray-800/50 border-b border-gray-700 px-4 py-2">
        <p className="text-sm">
          <span className="text-gray-400">Goal: </span>
          <span className="text-gray-200">{state.goal || 'No goal set'}</span>
        </p>
      </div>

      {/* Main Content */}
      <div className="p-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Left Column - Main Content */}
          <div className="lg:col-span-2 space-y-4">
            <ExperimentPanel state={state} />
            <MetricsChart experiments={state.experiments} />
          </div>

          {/* Right Column - Sidebar */}
          <div className="space-y-4">
            <ProcessMonitor
              processes={state.processes}
              maxProcesses={state.maxProcesses}
              onKill={onKillProcess}
            />
            <CostTracker
              tokenUsage={state.tokenUsage}
              cost={state.cost}
              budget={state.budget}
            />
            <GitStatus branch={state.branch} baseBranch={state.baseBranch} />
          </div>
        </div>

        {/* Experiment Log Viewer - Full Width at Bottom */}
        <div className="mt-4">
          <ExperimentLogViewer
            experimentLogs={state.experimentLogs}
            currentGeneration={state.currentGeneration}
          />
        </div>
      </div>
    </div>
  );
}
