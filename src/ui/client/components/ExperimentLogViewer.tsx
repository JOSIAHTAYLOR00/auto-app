import React, { useState, useEffect, useRef } from 'react';
import type { ExperimentLog, AIThought } from '../types';

interface ExperimentLogViewerProps {
  experimentLogs: ExperimentLog[];
  currentGeneration: number;
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDuration(startTime: number, endTime?: number): string {
  const end = endTime ?? Date.now();
  const ms = end - startTime;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function ThoughtIcon({ type }: { type: AIThought['type'] }) {
  switch (type) {
    case 'analysis':
      return <span className="text-blue-400">🔍</span>;
    case 'generation':
      return <span className="text-purple-400">⚡</span>;
    case 'build_error':
      return <span className="text-red-400">❌</span>;
    case 'fix_attempt':
      return <span className="text-yellow-400">🔧</span>;
    case 'reflection':
      return <span className="text-cyan-400">🤔</span>;
    case 'decision':
      return <span className="text-green-400">✓</span>;
    case 'learning':
      return <span className="text-orange-400">💡</span>;
    default:
      return <span className="text-gray-400">•</span>;
  }
}

function ThoughtEntry({ thought }: { thought: AIThought }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = thought.content.length > 150;

  return (
    <div className="pl-4 py-2 border-l-2 border-gray-700 hover:border-gray-500 transition-colors">
      <div className="flex items-start gap-2">
        <ThoughtIcon type={thought.type} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-gray-300">{thought.title}</span>
            <span className="text-xs text-gray-500">{formatTime(thought.timestamp)}</span>
          </div>
          <div className={`mt-1 text-xs text-gray-400 whitespace-pre-wrap ${!expanded && isLong ? 'line-clamp-3' : ''}`}>
            {thought.content}
          </div>
          {isLong && (
            <button
              onClick={() => setExpanded(!expanded)}
              className="text-xs text-blue-400 hover:text-blue-300 mt-1"
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ExperimentCard({ log, isActive }: { log: ExperimentLog; isActive: boolean }) {
  const [expanded, setExpanded] = useState(isActive);
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-expand active experiment
  useEffect(() => {
    if (isActive) {
      setExpanded(true);
    }
  }, [isActive]);

  // Auto-scroll to bottom when new thoughts arrive for active experiment
  useEffect(() => {
    if (isActive && expanded && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [log.thoughts.length, isActive, expanded]);

  const statusColor = log.status === 'running'
    ? 'border-blue-500'
    : log.status === 'completed'
    ? (log.summary?.goalMet ? 'border-green-500' : 'border-yellow-500')
    : 'border-red-500';

  const statusIcon = log.status === 'running'
    ? '⏳'
    : log.status === 'completed'
    ? (log.summary?.goalMet ? '✅' : '🔄')
    : '❌';

  return (
    <div className={`bg-gray-800 rounded-lg border-l-4 ${statusColor} overflow-hidden`}>
      {/* Header - Click to expand/collapse */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full px-4 py-3 flex items-center justify-between hover:bg-gray-750 transition-colors text-left"
      >
        <div className="flex items-center gap-3">
          <span className="text-lg">{statusIcon}</span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-200">
                Generation {log.generation}
              </span>
              {isActive && (
                <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded">
                  Active
                </span>
              )}
              {log.summary?.score !== undefined && (
                <span className={`text-xs px-2 py-0.5 rounded ${
                  log.summary.score >= 70 ? 'bg-green-500/20 text-green-400' :
                  log.summary.score >= 50 ? 'bg-yellow-500/20 text-yellow-400' :
                  'bg-red-500/20 text-red-400'
                }`}>
                  {log.summary.score}%
                </span>
              )}
            </div>
            <div className="text-xs text-gray-500 mt-0.5">
              {log.experimentId.slice(0, 8)} • {formatDuration(log.startTime, log.endTime)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500">{log.thoughts.length} thoughts</span>
          <svg
            className={`w-5 h-5 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Expanded content */}
      {expanded && (
        <div className="border-t border-gray-700">
          {/* Summary section if available */}
          {log.summary && (
            <div className="px-4 py-3 bg-gray-850 border-b border-gray-700">
              {log.summary.assessment && (
                <p className="text-sm text-gray-300 mb-2">{log.summary.assessment}</p>
              )}
              <div className="flex flex-wrap gap-4 text-xs">
                {log.summary.strengths && log.summary.strengths.length > 0 && (
                  <div>
                    <span className="text-green-400">Strengths:</span>
                    <span className="text-gray-400 ml-1">{log.summary.strengths[0]}</span>
                  </div>
                )}
                {log.summary.weaknesses && log.summary.weaknesses.length > 0 && (
                  <div>
                    <span className="text-yellow-400">Weaknesses:</span>
                    <span className="text-gray-400 ml-1">{log.summary.weaknesses[0]}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Thoughts stream */}
          <div
            ref={containerRef}
            className="max-h-64 overflow-y-auto"
          >
            {log.thoughts.length === 0 ? (
              <p className="text-gray-500 text-center py-4 text-sm">Waiting for AI thoughts...</p>
            ) : (
              <div className="divide-y divide-gray-700/50">
                {log.thoughts.map((thought, i) => (
                  <ThoughtEntry key={i} thought={thought} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ExperimentLogViewer({ experimentLogs, currentGeneration }: ExperimentLogViewerProps) {
  // Sort by generation descending (newest first)
  const sortedLogs = [...experimentLogs].sort((a, b) => b.generation - a.generation);

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-300">AI Dialogue</h2>
        <span className="text-xs text-gray-500">
          {experimentLogs.length} experiment{experimentLogs.length !== 1 ? 's' : ''}
        </span>
      </div>

      {sortedLogs.length === 0 ? (
        <div className="bg-gray-900 rounded py-8 text-center">
          <p className="text-gray-500 text-sm">No experiments started yet</p>
          <p className="text-gray-600 text-xs mt-1">AI thoughts will appear here as experiments run</p>
        </div>
      ) : (
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {sortedLogs.map((log) => (
            <ExperimentCard
              key={log.experimentId}
              log={log}
              isActive={log.generation === currentGeneration && log.status === 'running'}
            />
          ))}
        </div>
      )}
    </div>
  );
}
