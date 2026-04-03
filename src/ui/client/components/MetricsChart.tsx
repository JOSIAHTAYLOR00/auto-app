import React from 'react';
import type { ExperimentSummary } from '../types';

interface MetricsChartProps {
  experiments: ExperimentSummary[];
}

export default function MetricsChart({ experiments }: MetricsChartProps) {
  const maxScore = Math.max(...experiments.map((e) => e.score), 1);
  const chartHeight = 100;

  if (experiments.length === 0) {
    return (
      <div className="card">
        <h2 className="text-sm font-semibold text-gray-300 mb-3">Score History</h2>
        <div className="h-32 flex items-center justify-center text-gray-500 text-sm">
          No experiments yet
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <h2 className="text-sm font-semibold text-gray-300 mb-3">Score History</h2>

      {/* Chart */}
      <div className="relative h-32 bg-gray-900 rounded p-2">
        {/* Y-axis labels */}
        <div className="absolute left-0 top-2 bottom-6 w-8 flex flex-col justify-between text-xs text-gray-500">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>

        {/* Chart area */}
        <div className="ml-10 h-full relative">
          {/* Grid lines */}
          <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
            <div className="border-b border-gray-700 border-dashed" />
            <div className="border-b border-gray-700 border-dashed" />
            <div className="border-b border-gray-700" />
          </div>

          {/* Threshold line at 70% */}
          <div
            className="absolute left-0 right-0 border-t border-green-500/30 border-dashed"
            style={{ top: `${100 - 70}%` }}
          />

          {/* Data points and lines */}
          <svg className="absolute inset-0 w-full h-full overflow-visible">
            {/* Line connecting points */}
            {experiments.length > 1 && (
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="text-primary-500"
                points={experiments
                  .map((exp, i) => {
                    const x = (i / (experiments.length - 1)) * 100;
                    const y = 100 - (exp.score / maxScore) * 100;
                    return `${x}%,${y}%`;
                  })
                  .join(' ')}
              />
            )}

            {/* Data points */}
            {experiments.map((exp, i) => {
              const x = experiments.length > 1 ? (i / (experiments.length - 1)) * 100 : 50;
              const y = 100 - (exp.score / maxScore) * 100;
              return (
                <g key={exp.id}>
                  <circle
                    cx={`${x}%`}
                    cy={`${y}%`}
                    r="4"
                    className={exp.passed ? 'fill-green-500' : 'fill-red-500'}
                  />
                  {/* Hover tooltip area */}
                  <title>
                    Gen {exp.generation}: {(exp.score * 100).toFixed(1)}%
                    {exp.passed ? ' (passed)' : ' (failed)'}
                  </title>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center justify-center gap-4 mt-3 text-xs text-gray-400">
        <div className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-green-500" />
          <span>Passed</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-red-500" />
          <span>Failed</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="w-4 border-t border-green-500/30 border-dashed" />
          <span>Threshold (70%)</span>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-gray-700">
        <div className="text-center">
          <p className="text-xs text-gray-400">Experiments</p>
          <p className="text-sm font-semibold">{experiments.length}</p>
        </div>
        <div className="text-center">
          <p className="text-xs text-gray-400">Passed</p>
          <p className="text-sm font-semibold text-green-500">
            {experiments.filter((e) => e.passed).length}
          </p>
        </div>
        <div className="text-center">
          <p className="text-xs text-gray-400">Best Score</p>
          <p className="text-sm font-semibold">
            {(Math.max(...experiments.map((e) => e.score)) * 100).toFixed(1)}%
          </p>
        </div>
      </div>
    </div>
  );
}
