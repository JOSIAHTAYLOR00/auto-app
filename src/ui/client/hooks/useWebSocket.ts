import { useState, useEffect, useCallback, useRef } from 'react';
import type { UIState, LogEntry, ProcessInfo, WebSocketMessage } from '../types';

interface UseWebSocketReturn {
  state: UIState | null;
  connected: boolean;
  killProcess: (pid: number) => void;
  requestStop: () => void;
}

const initialState: UIState = {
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

export function useWebSocket(): UseWebSocketReturn {
  const [state, setState] = useState<UIState | null>(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number>();

  const connect = useCallback(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      console.log('WebSocket connected');
    };

    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
      // Attempt to reconnect after 2 seconds
      reconnectTimeoutRef.current = window.setTimeout(connect, 2000);
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as WebSocketMessage;
        handleMessage(message);
      } catch (error) {
        console.error('Failed to parse WebSocket message:', error);
      }
    };
  }, []);

  const handleMessage = useCallback((message: WebSocketMessage) => {
    switch (message.type) {
      case 'init':
        setState(message.payload as UIState);
        break;

      case 'state':
        setState((prev) => {
          if (!prev) return message.payload as UIState;
          return { ...prev, ...(message.payload as Partial<UIState>) };
        });
        break;

      case 'progress':
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            events: [...prev.events, message.payload as any],
          };
        });
        break;

      case 'log':
        setState((prev) => {
          if (!prev) return prev;
          const logs = [...prev.logs, message.payload as LogEntry];
          // Keep last 500 logs in UI
          return {
            ...prev,
            logs: logs.slice(-500),
          };
        });
        break;

      case 'processes':
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            processes: message.payload as ProcessInfo[],
          };
        });
        break;

      case 'pong':
        // Heartbeat response
        break;

      default:
        console.log('Unknown message type:', message.type);
    }
  }, []);

  const killProcess = useCallback((pid: number) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        type: 'killProcess',
        payload: pid,
      }));
    }
  }, []);

  const requestStop = useCallback(async () => {
    try {
      await fetch('/api/stop', { method: 'POST' });
    } catch (error) {
      console.error('Failed to request stop:', error);
    }
  }, []);

  useEffect(() => {
    connect();

    // Heartbeat
    const heartbeat = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 30000);

    return () => {
      clearInterval(heartbeat);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      wsRef.current?.close();
    };
  }, [connect]);

  return {
    state: state ?? initialState,
    connected,
    killProcess,
    requestStop,
  };
}
