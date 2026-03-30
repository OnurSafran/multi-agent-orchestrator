import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { RotateCcw, XCircle, ArrowLeft } from 'lucide-react';
import { ControlHeader } from '../components/ControlHeader';
import { ActionView } from '../components/ActionView';
import { WorkspaceExplorer } from '../components/WorkspaceExplorer';
import { SandboxTerminal } from '../components/SandboxTerminal';
import { DiffViewer } from '../components/DiffViewer';
import { TimeTravelDebugger } from '../components/TimeTravelDebugger';
import { useRunState } from '../hooks/useRunState';

export function Runner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [showDiff, setShowDiff] = useState(false);
  const [timeTravelStep, setTimeTravelStep] = useState<string | null>(null);
  const [timeTravelFiles, setTimeTravelFiles] = useState<{filepath: string, content: string}[] | null>(null);

  const handleTimeTravel = (stepId: string | null, files?: {filepath: string, content: string}[]) => {
    setTimeTravelStep(stepId);
    setTimeTravelFiles(files || null);
  };
  
  const {
    socket,
    connected,
    runId,
    runState,
    auditLogs,
    hitlRequest,
    startRun,
    attachRun,
    detachRun,
    respondToHitl,
    rollback,
    retryRun,
    cancelRun,
    reset,
    workspaceFiles,
    workspacePath,
    error
  } = useRunState();

  useEffect(() => {
    if (id && connected && socket) {
      attachRun(id);
    }
  }, [id, connected, socket, attachRun]);

  useEffect(() => {
    if (runId && runId !== id) {
      navigate(`/run/${runId}`, { replace: true });
    }
  }, [runId, id, navigate]);

  const handleBack = () => {
    if (id) detachRun(id);
    navigate('/dashboard');
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-dark-950 text-gray-100 overflow-hidden font-sans">
      <div className="h-0.5 bg-gradient-to-r from-accent-700 via-accent-500 to-purple-500 animate-gradient-x" />
      
      <ControlHeader 
        connected={connected} 
        runState={runState} 
        auditLogs={auditLogs}
      />

      <div className="flex-1 flex overflow-hidden">
        <WorkspaceExplorer 
          socket={socket} 
          runId={id}
          workspacePath={workspacePath}
          initialFiles={workspaceFiles} 
          isTimeTravel={!!timeTravelStep} 
          timeTravelStep={timeTravelStep}
          timeTravelFiles={timeTravelFiles || []} 
        />

        <main className="flex-1 flex flex-col min-w-[450px] bg-dark-950 border-r border-dark-700/50 relative">
          <div className="px-3 py-2 border-b border-dark-700/50 glass flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button 
                onClick={handleBack}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-dark-800 hover:bg-dark-700 rounded-lg text-xs transition-colors border border-dark-700/50"
              >
                <ArrowLeft size={11} />
                Dashboard
              </button>
              <span className="text-[10px] text-dark-500 font-mono">{id?.slice(-16)}</span>
            </div>

            <div className="flex items-center gap-2">
              <button 
                onClick={() => setShowDiff(!showDiff)}
                className="flex items-center gap-1.5 px-3 py-1 bg-accent-500/10 hover:bg-accent-500/20 text-accent-400 rounded-lg text-xs transition-colors border border-accent-500/20"
              >
                Code Diff
              </button>
              {(runState === 'failed' || runState === 'cancelled' || runState.startsWith('awaiting_') || error) && (
                <button 
                  onClick={() => id && retryRun(id)}
                  className="flex items-center gap-1.5 px-3 py-1 bg-green-500/10 hover:bg-green-500/20 text-green-400 rounded-lg text-xs transition-colors border border-green-500/20"
                >
                  <RotateCcw size={11} />
                  Retry
                </button>
              )}
              {(runState !== 'done' && runState !== 'cancelled' && runState !== 'failed' && runState !== 'idle' && !error) && (
                <button 
                  onClick={() => id && cancelRun(id)}
                  className="flex items-center gap-1.5 px-3 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-xs transition-colors border border-red-500/20"
                >
                  <XCircle size={11} />
                  Cancel
                </button>
              )}
            </div>
          </div>
          {showDiff && id && <DiffViewer runId={id} onClose={() => setShowDiff(false)} />}
          {id && <TimeTravelDebugger runId={id} auditLogs={auditLogs} onTimeTravel={handleTimeTravel} />}
          <ActionView 
            runId={runId || ''}
            runState={runState}
            auditLogs={auditLogs} 
            hitlRequest={hitlRequest} 
            onStartRun={startRun}
            onHitlResponse={respondToHitl} 
            onReset={reset}
            onRollback={rollback}
            error={error}
          />
        </main>

        <SandboxTerminal socket={socket} />
      </div>
    </div>
  );
}