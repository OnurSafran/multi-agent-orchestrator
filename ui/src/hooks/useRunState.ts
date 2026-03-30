import { useEffect, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

export type AuditLogEntry = {
  stepId: string;
  runId: string;
  timestamp: number;
  agentRole: string;
  actionSummary: string;
  artifactsModified: string[];
};

export type HitlRequest = {
  type: string;
  stories?: any[];
  architectOutput?: any;
  message?: string;
};

const DEFAULT_SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function useRunState(url: string = DEFAULT_SOCKET_URL) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runState, setRunState] = useState<string>('idle');
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [hitlRequest, setHitlRequest] = useState<HitlRequest | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<{ filepath: string, content: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const newSocket = io(url);
    setSocket(newSocket);

    newSocket.on('connect', () => {
      setConnected(true);
      console.log('Connected to orchestrator at:', url);
    });

    newSocket.on('disconnect', () => {
      setConnected(false);
      setRunState('idle');
      setError(null);
    });

    newSocket.on('FSM_STATE_CHANGED', (data: { state: string; context: any }) => {
      if (data.context?.id) setRunId(data.context.id);
      setRunState(data.state);
      setError(null); // Clear error on state change (might be resuming)
      if (!data.state.includes('awaiting_')) {
        setHitlRequest(null);
      }
    });

    newSocket.on('AUDIT_LOG_ENTRY', (entry: AuditLogEntry) => {
      setAuditLogs(prev => [...prev, entry]);
    });

    newSocket.on('AUDIT_LOG_HISTORY', (data: { runId: string; history: AuditLogEntry[] }) => {
      setAuditLogs(data.history);
    });

    newSocket.on('HITL_REQUIRED', (data: HitlRequest) => {
      setHitlRequest(data);
    });

    newSocket.on('ERROR', (err: { message: string }) => {
      console.error('Orchestrator Error:', err.message);
      setError(err.message);
    });

    newSocket.on('WORKSPACE_SYNC', (data: { runId: string, files: { filepath: string, content: string }[] }) => {
      setWorkspaceFiles(data.files);
    });

    return () => {
      newSocket.close();
    };
  }, [url]);

  const startRun = useCallback((config: { prompt: string; projectName: string; gitRepo?: string }) => {
    if (socket && connected) {
      setAuditLogs([]);
      setHitlRequest(null);
      setError(null);
      socket.emit('START_RUN', config);
    }
  }, [socket, connected]);

  const attachRun = useCallback((id: string) => {
    if (socket && connected) {
      setRunId(id);
      socket.emit('ATTACH_RUN', { runId: id });
    }
  }, [socket, connected]);

  const detachRun = useCallback((id: string) => {
    if (socket && connected) {
      socket.emit('DETACH_RUN', { runId: id });
      setRunId(null);
      setAuditLogs([]);
      setRunState('idle');
      setHitlRequest(null);
    }
  }, [socket, connected]);

  const cancelRun = useCallback((id: string) => {
    if (socket && connected) {
      socket.emit('CANCEL_RUN', { runId: id });
    }
  }, [socket, connected]);

  const respondToHitl = useCallback((action: 'APPROVE' | 'REJECT' | 'REVISE' | 'INTERVENTION', data?: any) => {
    if (!socket || !connected || !runId) return;
    
    const payload = { ...data, runId };

    if (action === 'APPROVE') {
      socket.emit('USER_APPROVED', payload);
    } else if (action === 'REJECT') {
      socket.emit('USER_REJECTED', payload);
    } else if (action === 'REVISE') {
      socket.emit('USER_REVISED', payload);
    } else if (action === 'INTERVENTION') {
      socket.emit('USER_INTERVENTION_PROVIDED', payload);
    }
    setHitlRequest(null);
  }, [socket, connected, runId]);

  const rollback = useCallback((stepId: string) => {
    if (socket && connected && runId) {
      socket.emit('ROLLBACK_TO_STEP', { runId, stepId });
    }
  }, [socket, connected, runId]);

  const retryRun = useCallback((id: string) => {
    if (socket && connected) {
      setError(null);
      socket.emit('RETRY_RUN', { runId: id });
    }
  }, [socket, connected]);

  const deleteRun = useCallback((id: string) => {
    if (socket && connected) {
      socket.emit('DELETE_RUN', { runId: id });
    }
  }, [socket, connected]);

  const reset = useCallback(() => {
    setAuditLogs([]);
    setHitlRequest(null);
    setRunState('idle');
    setRunId(null);
  }, []);

  return {
    socket,
    connected,
    runId,
    runState,
    auditLogs,
    hitlRequest,
    startRun,
    attachRun,
    detachRun,
    cancelRun,
    respondToHitl,
    rollback,
    retryRun,
    deleteRun,
    reset,
    workspaceFiles,
    error
  };
}
