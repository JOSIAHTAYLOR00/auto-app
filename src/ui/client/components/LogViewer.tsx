import React, { useState, useRef, useEffect } from 'react';
import type { LogEntry } from '../types';

interface LogViewerProps {
  logs: LogEntry[];
}

type LogLevel = 'all' | 'debug' | 'info' | 'warn' | 'error';

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function LogViewer({ logs }: LogViewerProps) {
  const [filter, setFilter] = useState<LogLevel>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  const filteredLogs = logs.filter((log) => {
    if (filter !== 'all' && log.level !== filter) return false;
    if (search && !log.message.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs, autoScroll]);

  return (
    <div className="card">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-300">Logs</h2>
        <div className="flex items-center gap-2">
          {/* Level Filter */}
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as LogLevel)}
            className="bg-gray-700 border border-gray-600 rounded text-xs px-2 py-1 text-gray-300"
          >
            <option value="all">All</option>
            <option value="debug">Debug</option>
            <option value="info">Info</option>
            <option value="warn">Warn</option>
            <option value="error">Error</option>
          </select>

          {/* Auto-scroll toggle */}
          <label className="flex items-center gap-1 text-xs text-gray-400 cursor-pointer">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="w-3 h-3"
            />
            Auto-scroll
          </label>

          {/* Search */}
          <input
            type="text"
            placeholder="Search..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="bg-gray-700 border border-gray-600 rounded text-xs px-2 py-1 text-gray-300 w-24"
          />
        </div>
      </div>

      {/* Log Container */}
      <div
        ref={containerRef}
        className="bg-gray-900 rounded h-48 overflow-y-auto font-mono text-xs"
      >
        {filteredLogs.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No logs yet</p>
        ) : (
          filteredLogs.map((log, i) => (
            <div key={i} className={`log-entry log-${log.level}`}>
              <span className="text-gray-500">{formatTime(log.timestamp)}</span>
              <span className={`ml-2 ${
                log.level === 'error' ? 'text-red-400' :
                log.level === 'warn' ? 'text-yellow-400' :
                log.level === 'info' ? 'text-blue-400' :
                'text-gray-400'
              }`}>
                [{log.level}]
              </span>
              <span className="ml-2">{log.message}</span>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between mt-2 text-xs text-gray-500">
        <span>{filteredLogs.length} entries</span>
        {logs.length > filteredLogs.length && (
          <span>{logs.length - filteredLogs.length} filtered</span>
        )}
      </div>
    </div>
  );
}
