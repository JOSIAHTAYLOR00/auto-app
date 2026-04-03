import React from 'react';
import { useWebSocket } from './hooks/useWebSocket';
import Dashboard from './components/Dashboard';

export default function App() {
  const { state, connected, killProcess, requestStop } = useWebSocket();

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin h-8 w-8 border-4 border-primary-500 border-t-transparent rounded-full mx-auto mb-4"></div>
          <p className="text-gray-400">Connecting to ASEF...</p>
        </div>
      </div>
    );
  }

  return (
    <Dashboard
      state={state}
      connected={connected}
      onKillProcess={killProcess}
      onStop={requestStop}
    />
  );
}
