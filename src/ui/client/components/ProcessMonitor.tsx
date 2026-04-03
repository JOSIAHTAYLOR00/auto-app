import React from 'react';
import type { ProcessInfo } from '../types';

interface ProcessMonitorProps {
  processes: ProcessInfo[];
  maxProcesses: number;
  onKill: (pid: number) => void;
}

function formatDuration(startTime: number): string {
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  if (elapsed < 60) return `${elapsed}s`;
  const minutes = Math.floor(elapsed / 60);
  const seconds = elapsed % 60;
  return `${minutes}m ${seconds}s`;
}

export default function ProcessMonitor({ processes, maxProcesses, onKill }: ProcessMonitorProps) {
  return (
    <div className="card">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-300">Processes</h2>
        <span className={`text-xs font-mono ${
          processes.length >= maxProcesses ? 'text-yellow-500' : 'text-gray-400'
        }`}>
          {processes.length}/{maxProcesses}
        </span>
      </div>

      {processes.length === 0 ? (
        <p className="text-xs text-gray-500 text-center py-4">No active processes</p>
      ) : (
        <div className="space-y-2 max-h-48 overflow-y-auto">
          {processes.map((proc) => (
            <div
              key={proc.pid}
              className="flex items-center justify-between bg-gray-900/50 rounded p-2"
            >
              <div className="flex-1 min-w-0 mr-2">
                <p className="text-xs font-mono text-gray-300 truncate" title={proc.command}>
                  {proc.command}
                </p>
                <p className="text-xs text-gray-500">
                  PID {proc.pid} • {formatDuration(proc.startTime)}
                </p>
              </div>
              <button
                onClick={() => onKill(proc.pid)}
                className="btn btn-ghost text-xs text-red-400 hover:text-red-300 hover:bg-red-900/30"
              >
                Kill
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Capacity indicator */}
      <div className="mt-3">
        <div className="progress-bar h-1">
          <div
            className={`h-full transition-all duration-300 ${
              processes.length >= maxProcesses ? 'bg-yellow-500' : 'bg-primary-500'
            }`}
            style={{ width: `${(processes.length / maxProcesses) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
