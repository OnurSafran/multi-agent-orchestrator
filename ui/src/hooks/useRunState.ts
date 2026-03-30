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
  stories?: Array<{ title: string; description: string }>;
  conflict_resolutions?: string[];
  architectOutput?: {
    techStack?: string[];
    schemaSuggestions?: string;
    instructions?: Array<{ file: string; description: string }>;
    conflict_detected?: boolean;
  };
  message?: string;
};

interface FsmStateChangedData {
  state: string;
  context: {
    id?: string;
    workspacePath?: string;
    [key: string]: unknown;
  };
}

const DEFAULT_SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function useRunState(url: string = DEFAULT_SOCKET_URL) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [runState, setRunState] = useState<string>('idle');
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [hitlRequest, setHitlRequest] = useState<HitlRequest | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<{ filepath: string, content: string }[]>([]);
  const [workspacePath, setWorkspacePath] = useState<string>('');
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

    newSocket.on('FSM_STATE_CHANGED', (data: FsmStateChangedData) => {
      if (data.context?.id) setRunId(data.context.id);
      if (data.context?.workspacePath) setWorkspacePath(data.context.workspacePath as string);
      
      setRunState(data.state);
      setError(null); 
      if (!data.state.includes('awaiting_')) {
        setHitlRequest(null);
      }
    });

    newSocket.on('AUDIT_LOG_ENTRY', (entry: AuditLogEntry) => {
      setAuditLogs(prev => {
        if (prev.some(log => log.stepId === entry.stepId)) return prev;
        return [...prev, entry];
      });

      if (entry.artifactsModified && entry.artifactsModified.length > 0) {
        newSocket.emit('ATTACH_RUN', { runId: entry.runId });
      }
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
    
    newSocket.on('WORKSPACE_CREATED', (data: { runId: string; workspacePath: string }) => {
      setWorkspacePath(data.workspacePath);
    });

    return () => {
      newSocket.close();
    };
  }, [url]);

  const startRun = useCallback((config: { prompt: string; projectName: string; gitRepo?: string }) => {
    if (socket && connected) {
      setRunId(null); 
      setRunState('starting'); 
      setAuditLogs([]);
      setHitlRequest(null);
      setError(null);
      setWorkspaceFiles([]);
      setWorkspacePath('');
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
      setWorkspaceFiles([]);
      setWorkspacePath('');
      setError(null);
    }
  }, [socket, connected]);

  const cancelRun = useCallback((id: string) => {
    if (socket && connected) {
      socket.emit('CANCEL_RUN', { runId: id });
    }
  }, [socket, connected]);

  const respondToHitl = useCallback((action: 'APPROVE' | 'REJECT' | 'REVISE' | 'INTERVENTION', data?: Record<string, string | number>) => {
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

  const reset = useCallback(() => {
    if (socket && connected && runId) {
      socket.emit('DETACH_RUN', { runId });
    }
    setAuditLogs([]);
    setHitlRequest(null);
    setRunState('idle');
    setRunId(null);
    setWorkspaceFiles([]);
    setWorkspacePath('');
    setError(null);
  }, [socket, connected, runId]);

  const deleteRun = useCallback((id: string) => {
    if (socket && connected) {
      socket.emit('DELETE_RUN', { runId: id });
      if (id === runId) {
        reset();
      }
    }
  }, [socket, connected, runId, reset]);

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
    workspacePath,
    error
  };
}