import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trash2, ExternalLink, Plus, XCircle, RotateCcw, Activity, Zap, AlertTriangle } from 'lucide-react';
import { useRunState } from '../hooks/useRunState';
import { motion, AnimatePresence } from 'framer-motion';

type Run = {
  id: string;
  projectName: string;
  originalPrompt: string;
  status: string;
  currentStep: string;
  updatedAt: string;
};

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export function Dashboard() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [showNewRun, setShowNewRun] = useState(false);
  const navigate = useNavigate();
  // FIX: Destructure runId to drive programmatic navigation
  const { socket, connected, runId, startRun, cancelRun, deleteRun, retryRun, error } = useRunState();

  const fetchRuns = async () => {
    try {
      const response = await fetch(`${API_URL}/api/runs`);
      const data = await response.json();
      setRuns(data);
    } catch (err) {
      console.error('Failed to fetch runs:', err);
    }
  };

  useEffect(() => {
    fetchRuns();

    if (socket && connected) {
      socket.emit('JOIN_DASHBOARD');
      
      const handleRunsUpdated = (updatedRun: Run) => {
        setRuns(prev => {
          const index = prev.findIndex(r => r.id === updatedRun.id);
          if (index > -1) {
            const newRuns = [...prev];
            newRuns[index] = { ...newRuns[index], ...updatedRun };
            return newRuns;
          }
          return [updatedRun, ...prev];
        });
      };

      const handleRunDeleted = ({ runId }: { runId: string }) => {
        setRuns(prev => prev.filter(r => r.id !== runId));
      };

      socket.on('RUNS_UPDATED', handleRunsUpdated);
      socket.on('RUN_DELETED', handleRunDeleted);

      return () => {
        socket.emit('LEAVE_DASHBOARD');
        socket.off('RUNS_UPDATED', handleRunsUpdated);
        socket.off('RUN_DELETED', handleRunDeleted);
      };
    }
  }, [socket, connected]);

  // FIX: Automatically navigate to the newly created project workspace
  useEffect(() => {
    if (runId && !showNewRun) {
      navigate(`/run/${runId}`);
    }
  }, [runId, navigate, showNewRun]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'running': return 'text-accent-400 bg-accent-500/10 border-accent-500/20';
      case 'awaiting_input': return 'text-amber-400 bg-amber-400/10 border-amber-400/20';
      case 'done': return 'text-green-400 bg-green-400/10 border-green-400/20';
      case 'failed': return 'text-red-400 bg-red-400/10 border-red-400/20';
      case 'cancelled': return 'text-gray-400 bg-gray-400/10 border-gray-400/20';
      default: return 'text-dark-400 bg-dark-700 border-dark-600';
    }
  };

  const getStatusDot = (status: string) => {
    switch (status) {
      case 'running': return 'bg-accent-400';
      case 'awaiting_input': return 'bg-amber-400';
      case 'done': return 'bg-green-400';
      case 'failed': return 'bg-red-400';
      default: return 'bg-gray-500';
    }
  };

  const handleStartNewRun = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const prompt = formData.get('prompt') as string;
    const projectName = formData.get('projectName') as string;
    const gitRepo = formData.get('gitRepo') as string;
    
    if (prompt && projectName) {
      const config: { prompt: string; projectName: string; gitRepo?: string } = { prompt, projectName };
      if (gitRepo?.trim()) {
        config.gitRepo = gitRepo.trim();
      }
      startRun(config);
      setShowNewRun(false); // Triggers the navigation useEffect
    }
  };

  return (
    <div className="min-h-screen bg-dark-950 text-gray-100 font-sans overflow-auto">
      {/* Gradient accent bar */}
      <div className="h-0.5 bg-gradient-to-r from-accent-700 via-accent-500 to-purple-500 animate-gradient-x" />
      
      <header className="max-w-6xl mx-auto flex justify-between items-center pt-10 pb-8 px-8">
        <div className="flex items-center gap-4">
          <div className="p-2.5 bg-accent-500/15 rounded-xl border border-accent-500/20">
            <Activity className="w-6 h-6 text-accent-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Agent Orchestrator</h1>
            <p className="text-xs text-dark-400 mt-0.5">Multi-Agent Software Development Lifecycle</p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <div className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full border ${
            connected ? 'text-green-400 bg-green-500/10 border-green-500/20' : 'text-red-400 bg-red-500/10 border-red-500/20'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-green-400 animate-pulse' : 'bg-red-400'}`} />
            {connected ? 'Connected' : 'Disconnected'}
          </div>
          <button 
            onClick={() => setShowNewRun(true)}
            className="flex items-center gap-2 bg-accent-600 hover:bg-accent-500 text-white px-5 py-2.5 rounded-xl font-semibold transition-all shadow-lg shadow-accent-500/20 hover:shadow-accent-500/30 active:scale-[0.97]"
          >
            <Plus className="w-4 h-4" />
            New Project
          </button>
        </div>
      </header>

      {error && (
        <div className="max-w-6xl mx-auto px-8 mb-6 animate-float-in">
           <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex items-center gap-3 text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-medium">{error}</p>
           </div>
        </div>
      )}

      <main className="max-w-6xl mx-auto px-8 pb-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          <AnimatePresence>
            {runs.map((run, idx) => (
              <motion.div
                key={run.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ y: -4, scale: 1.01 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ delay: idx * 0.05, duration: 0.3 }}
                className="glass border border-dark-700/50 rounded-2xl p-5 hover:border-accent-500/30 transition-all group flex flex-col cursor-pointer hover:shadow-2xl hover:shadow-accent-500/10"
                onClick={() => navigate(`/run/${run.id}`)}
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-base mb-1.5 truncate">{run.projectName}</h3>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${getStatusColor(run.status)}`}>
                        <span className={`w-1 h-1 rounded-full ${getStatusDot(run.status)} ${run.status === 'running' ? 'animate-pulse' : ''}`} />
                        {run.status.replace('_', ' ')}
                      </span>
                      <span className="text-[10px] text-dark-400 font-mono bg-dark-800 px-1.5 py-0.5 rounded">
                        {run.currentStep}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mb-4 flex-1">
                  <p className="text-[13px] text-dark-400 line-clamp-2 leading-relaxed">
                    "{run.originalPrompt}"
                  </p>
                </div>
                
                <div className="flex justify-between items-center pt-3 border-t border-dark-700/30" onClick={e => e.stopPropagation()}>
                  <div className="flex gap-1">
                    {(run.status === 'failed' || run.status === 'cancelled' || run.status === 'awaiting_input') && (
                      <button 
                        onClick={() => retryRun(run.id)}
                        className="p-1.5 hover:bg-green-500/15 rounded-lg text-green-400 transition-colors"
                        title="Retry Run"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {run.status === 'running' && (
                      <button 
                        onClick={() => cancelRun(run.id)}
                        className="p-1.5 hover:bg-red-500/15 rounded-lg text-red-400 transition-colors"
                        title="Cancel Run"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(run.status === 'done' || run.status === 'failed' || run.status === 'cancelled') && (
                      <button 
                        onClick={() => {
                          if (window.confirm(`Delete project "${run.projectName}"? This cannot be undone.`)) {
                            deleteRun(run.id);
                          }
                        }}
                        className="p-1.5 hover:bg-red-500/15 rounded-lg text-red-400 transition-colors"
                        title="Delete Project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button 
                    onClick={() => navigate(`/run/${run.id}`)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-accent-400 hover:text-accent-300 transition-colors"
                  >
                    Open
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
                
                <div className="mt-3 flex justify-between items-center text-[9px] text-dark-500 uppercase tracking-widest">
                  <span>
                    {new Date(run.updatedAt).toLocaleTimeString()}
                  </span>
                  <span className="font-mono opacity-40">{run.id.slice(-12)}</span>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {runs.length === 0 && (
          <div className="text-center py-24 border border-dashed border-dark-700/50 rounded-2xl bg-dark-900/30">
            <div className="w-14 h-14 bg-dark-800 border border-dark-700/50 rounded-2xl flex items-center justify-center mx-auto mb-5">
              <Zap className="w-7 h-7 text-dark-500" />
            </div>
            <p className="text-dark-400 font-medium mb-1.5">No projects yet</p>
            <p className="text-sm text-dark-500">Click <span className="text-accent-400 font-semibold">"New Project"</span> to start your first orchestrated workflow.</p>
          </div>
        )}
      </main>

      {/* New Project Modal */}
      <AnimatePresence>
        {showNewRun && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-dark-850 border border-dark-700/50 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-dark-700/50">
                <h2 className="text-xl font-bold">Start New Project</h2>
                <p className="text-xs text-dark-400 mt-1">Configure an orchestrated agent workflow</p>
              </div>
              <form onSubmit={handleStartNewRun} className="p-6 space-y-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-dark-400 uppercase tracking-wider">Project Name</label>
                  <input 
                    required
                    name="projectName"
                    placeholder="e.g. My Awesome Web App"
                    className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500/30 transition-all text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-dark-400 uppercase tracking-wider">Git Repository URL (Optional)</label>
                  <input 
                    name="gitRepo"
                    placeholder="e.g. https://github.com/user/boilerplate.git"
                    className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500/30 transition-all text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-dark-400 uppercase tracking-wider">What do you want to build?</label>
                  <textarea 
                    required
                    name="prompt"
                    rows={4}
                    placeholder="Describe your project goal, tech stack, or specific requirements..."
                    className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-accent-500/50 focus:border-accent-500/30 transition-all text-sm resize-none"
                  />
                </div>
                <div className="flex gap-3 justify-end pt-3">
                  <button 
                    type="button"
                    onClick={() => setShowNewRun(false)}
                    className="px-4 py-2.5 bg-dark-700 hover:bg-dark-600 rounded-xl text-sm font-medium transition-colors"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    className="px-6 py-2.5 bg-accent-600 hover:bg-accent-500 rounded-xl text-sm font-semibold transition-all shadow-lg shadow-accent-500/20 active:scale-[0.97]"
                  >
                    Initialize Workflow
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}