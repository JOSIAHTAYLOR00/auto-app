import React from 'react';
import type { UIState } from '../types';

interface ExperimentPanelProps {
  state: UIState;
}

export default function ExperimentPanel({ state }: ExperimentPanelProps) {
  const progress = state.maxGenerations > 0
    ? (state.currentGeneration / state.maxGenerations) * 100
    : 0;

  const latestExperiment = state.experiments[state.experiments.length - 1];

  return (
    <div className="card">
      <h2 className="text-sm font-semibold text-gray-300 mb-3">Experiment Progress</h2>

      {/* Progress Bar */}
      <div className="mb-4">
        <div className="flex items-center justify-between text-xs text-gray-400 mb-1">
          <span>Generation {state.currentGeneration} of {state.maxGenerations}</span>
          <span>{Math.round(progress)}%</span>
        </div>
        <div className="progress-bar">
          <div className="progress-fill" style={{ width: `${progress}%` }} />
        </div>
      </div>

      {/* Status Grid */}
      <div className="grid grid-cols-2 gap-4 mb-4">
        {/* Build Status */}
        <div className="bg-gray-900/50 rounded p-3">
          <div className="flex items-center gap-2 mb-1">
            <span className={`text-lg ${state.lastBuildSuccess ? 'text-green-500' : state.lastBuildSuccess === false ? 'text-red-500' : 'text-gray-500'}`}>
              {state.lastBuildSuccess ? '✓' : state.lastBuildSuccess === false ? '✗' : '○'}
            </span>
            <span className="text-sm font-medium">Build</span>
          </div>
          {state.lastBuildDuration !== undefined && (
            <p className="text-xs text-gray-400">
              {(state.lastBuildDuration / 1000).toFixed(1)}s
            </p>
          )}
        </div>

        {/* Test Status */}
        <div className="bg-gray-900/50 rounded p-3">
          <div className="flex items-center gap-2 mb-1">
            <span className={`text-lg ${
              state.lastTestsPassed === state.lastTestsTotal && state.lastTestsTotal
                ? 'text-green-500'
                : state.lastTestsPassed !== undefined && state.lastTestsTotal
                ? 'text-yellow-500'
                : 'text-gray-500'
            }`}>
              {state.lastTestsPassed === state.lastTestsTotal && state.lastTestsTotal
                ? '✓'
                : state.lastTestsPassed !== undefined
                ? '~'
                : '○'}
            </span>
            <span className="text-sm font-medium">Tests</span>
          </div>
          {state.lastTestsPassed !== undefined && state.lastTestsTotal !== undefined && (
            <p className="text-xs text-gray-400">
              {state.lastTestsPassed}/{state.lastTestsTotal} passed
            </p>
          )}
        </div>
      </div>

      {/* Score */}
      <div className="bg-gray-900/50 rounded p-3 mb-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Current Score</span>
          <span className={`text-xl font-bold ${
            (latestExperiment?.score ?? 0) >= 0.7
              ? 'text-green-500'
              : (latestExperiment?.score ?? 0) >= 0.5
              ? 'text-yellow-500'
              : 'text-gray-400'
          }`}>
            {latestExperiment
              ? `${(latestExperiment.score * 100).toFixed(1)}%`
              : '—'}
          </span>
        </div>
        {state.bestScore > 0 && (
          <p className="text-xs text-gray-400 mt-1">
            Best: {(state.bestScore * 100).toFixed(1)}%
          </p>
        )}
      </div>

      {/* Latest Changes */}
      {latestExperiment?.changes && latestExperiment.changes.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-gray-400 mb-2">Latest Changes</h3>
          <div className="space-y-1">
            {latestExperiment.changes.slice(0, 5).map((change, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <span className={`${
                  change.type === 'create' ? 'text-green-500' :
                  change.type === 'delete' ? 'text-red-500' :
                  'text-yellow-500'
                }`}>
                  {change.type === 'create' ? '+' : change.type === 'delete' ? '-' : '~'}
                </span>
                <span className="text-gray-300 truncate font-mono">{change.path}</span>
              </div>
            ))}
            {latestExperiment.changes.length > 5 && (
              <p className="text-xs text-gray-500">
                +{latestExperiment.changes.length - 5} more
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
