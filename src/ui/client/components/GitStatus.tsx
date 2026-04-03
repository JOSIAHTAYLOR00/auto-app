import React from 'react';

interface GitStatusProps {
  branch?: string;
  baseBranch?: string;
}

export default function GitStatus({ branch, baseBranch }: GitStatusProps) {
  return (
    <div className="card">
      <h2 className="text-sm font-semibold text-gray-300 mb-3">Git</h2>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-gray-400">Branch</span>
          <span className="font-mono text-primary-400 truncate max-w-[60%]" title={branch}>
            {branch || '—'}
          </span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-gray-400">Base</span>
          <span className="font-mono text-gray-300">{baseBranch || 'main'}</span>
        </div>
      </div>

      {/* Visual branch indicator */}
      {branch && (
        <div className="mt-3 pt-3 border-t border-gray-700">
          <div className="flex items-center gap-2 text-xs text-gray-400">
            <span className="w-2 h-2 rounded-full bg-gray-500" />
            <span className="flex-1 border-t border-dashed border-gray-600" />
            <span className="w-2 h-2 rounded-full bg-primary-500" />
          </div>
          <div className="flex items-center justify-between mt-1 text-xs text-gray-500">
            <span>{baseBranch || 'main'}</span>
            <span className="truncate max-w-[60%]">{branch.split('/').pop()}</span>
          </div>
        </div>
      )}
    </div>
  );
}
