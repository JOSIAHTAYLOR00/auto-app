import React from 'react';

interface CostTrackerProps {
  tokenUsage: { prompt: number; completion: number; total: number };
  cost: number;
  budget?: number;
}

function formatNumber(n: number): string {
  if (n >= 1000000) {
    return `${(n / 1000000).toFixed(2)}M`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1)}K`;
  }
  return n.toString();
}

export default function CostTracker({ tokenUsage, cost, budget }: CostTrackerProps) {
  const budgetPercent = budget ? (cost / budget) * 100 : 0;
  const isOverBudget = budget && cost >= budget;
  const isNearBudget = budget && budgetPercent >= 80;

  return (
    <div className="card">
      <h2 className="text-sm font-semibold text-gray-300 mb-3">Cost</h2>

      {/* Token Usage */}
      <div className="space-y-2 mb-4">
        <div className="flex items-center justify-between text-xs">
          <span className="text-gray-400">Input tokens</span>
          <span className="font-mono text-gray-300">{formatNumber(tokenUsage.prompt)}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-gray-400">Output tokens</span>
          <span className="font-mono text-gray-300">{formatNumber(tokenUsage.completion)}</span>
        </div>
        <div className="flex items-center justify-between text-xs border-t border-gray-700 pt-2">
          <span className="text-gray-400">Total tokens</span>
          <span className="font-mono text-gray-200 font-medium">{formatNumber(tokenUsage.total)}</span>
        </div>
      </div>

      {/* Cost Display */}
      <div className="bg-gray-900/50 rounded p-3 mb-3">
        <div className="flex items-center justify-between">
          <span className="text-sm">Spent</span>
          <span className={`text-lg font-bold font-mono ${
            isOverBudget ? 'text-red-500' : isNearBudget ? 'text-yellow-500' : 'text-green-500'
          }`}>
            ${cost.toFixed(4)}
          </span>
        </div>
      </div>

      {/* Budget Progress */}
      {budget && (
        <div>
          <div className="flex items-center justify-between text-xs text-gray-400 mb-1">
            <span>Budget</span>
            <span>${budget.toFixed(2)}</span>
          </div>
          <div className="progress-bar">
            <div
              className={`h-full transition-all duration-300 ${
                isOverBudget ? 'bg-red-500' : isNearBudget ? 'bg-yellow-500' : 'bg-green-500'
              }`}
              style={{ width: `${Math.min(budgetPercent, 100)}%` }}
            />
          </div>
          <p className="text-xs text-gray-500 mt-1 text-right">
            {budgetPercent.toFixed(1)}% used
          </p>
        </div>
      )}
    </div>
  );
}
