import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Send, AlertTriangle, MessageCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { AuditTrail } from './AuditTrail';
import type { AuditLogEntry } from './AuditTrail';

export interface HitlRequest {
  type: string;
  stories?: Array<{ title: string; description: string; }>;
  conflict_resolutions?: string[];
  architectOutput?: {
    techStack?: string[];
    schemaSuggestions?: string;
    instructions?: Array<{ file: string; description: string }>;
    conflict_detected?: boolean;
  };
  message?: string;
}

interface ActionViewProps {
  runId: string | null;
  runState: string;
  auditLogs: AuditLogEntry[];
  hitlRequest: HitlRequest | null;
  error?: string | null;
  onStartRun: (config: { prompt: string; projectName: string; gitRepo?: string }) => void;
  onHitlResponse: (action: 'APPROVE' | 'REJECT' | 'REVISE' | 'INTERVENTION', data?: Record<string, string | number>) => void;
  onReset: () => void;
  onRollback: (stepId: string) => void;
}

export const ActionView: React.FC<ActionViewProps> = ({ runId, runState, auditLogs, hitlRequest, error, onStartRun, onHitlResponse, onReset, onRollback }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [prompt, setPrompt] = useState('');
  const [projectName, setProjectName] = useState('');
  const [gitRepo, setGitRepo] = useState('');
  
  const [selectedStory, setSelectedStory] = useState<number>(0);
  const [selectedResolution, setSelectedResolution] = useState<number>(0);
  const [interventionText, setInterventionText] = useState('');
  const [feedbackMode, setFeedbackMode] = useState<'none' | 'revise'>('none');
  const [revisionText, setRevisionText] = useState('');
  
  const [autoScroll, setAutoScroll] = useState(true);

  const isLocked = runState === 'restoring_rollback';

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
      const isNearBottom = scrollHeight - scrollTop - clientHeight < 50;
      setAutoScroll(isNearBottom);
    }
  };

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [auditLogs, hitlRequest, error, autoScroll]);

  useEffect(() => {
    if (hitlRequest) {
      setSelectedStory(0);
      setSelectedResolution(0);
      setInterventionText('');
      setRevisionText('');
      setFeedbackMode('none');
      setAutoScroll(true);
    }
  }, [hitlRequest]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (prompt.trim() && projectName.trim() && runState === 'idle') {
      onStartRun({ prompt: prompt.trim(), projectName: projectName.trim(), gitRepo: gitRepo.trim() });
      setPrompt('');
      setProjectName('');
      setGitRepo('');
      setAutoScroll(true);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-dark-950 border-r border-dark-700/50 relative overflow-hidden">
      <div className="px-5 py-2.5 border-b border-dark-700/50 glass z-20 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Terminal size={14} className="text-dark-400" />
          <span className="text-[10px] font-bold text-dark-400 uppercase tracking-widest">Action View & Approvals</span>
        </div>
        {isLocked && (
          <div className="flex items-center space-x-2 text-purple-400 animate-pulse">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-500" />
            <span className="text-[10px] font-bold uppercase tracking-wider">Restoring Snapshot...</span>
          </div>
        )}
      </div>
      
      <div className="flex-1 overflow-y-auto p-5 space-y-4" ref={scrollRef} onScroll={handleScroll}>
        
        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex items-start space-x-3 mb-4 animate-float-in">
            <AlertTriangle className="text-red-400 shrink-0 mt-0.5" size={16} />
            <div className="flex-1">
              <h4 className="text-red-400 font-bold text-xs uppercase tracking-wider mb-1">Execution Error</h4>
              <p className="text-sm text-gray-300">{error}</p>
            </div>
          </div>
        )}

        <AuditTrail 
          logs={auditLogs} 
          onRollback={onRollback} 
          isRollbackLocked={isLocked || (runState !== 'idle' && runState !== 'failed' && runState !== 'cancelled' && runState !== 'done' && !runState.startsWith('awaiting_'))} 
        />

        {auditLogs.length === 0 && runState === 'idle' && !runId && (
            <div className="flex flex-col items-center justify-center p-8 mt-10 max-w-xl mx-auto border border-dark-700/50 bg-dark-850 rounded-2xl shadow-xl animate-float-in">
               <div className="w-12 h-12 bg-accent-500/15 text-accent-500 rounded-xl flex items-center justify-center mb-4 border border-accent-500/20">
                 <Terminal size={24} />
               </div>
               <span className="text-xl font-bold text-gray-200 mb-2">Start a New Project</span>
               <span className="text-sm text-dark-400 mb-8 text-center leading-relaxed">Configure your orchestrated workspace by providing a name, an optional git origin URL, and initial instructions.</span>
               
               <form className="w-full space-y-4 text-left" onSubmit={handleSubmit}>
                 <div>
                   <label className="block text-[10px] font-bold text-dark-400 uppercase tracking-widest mb-1.5 ml-1">Project Name *</label>
                   <input 
                     type="text" 
                     value={projectName}
                     onChange={(e) => setProjectName(e.target.value)}
                     placeholder="e.g. e-commerce-dashboard"
                     className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500/40 focus:border-accent-500/30 text-gray-100 placeholder-dark-500 transition-all"
                     required
                   />
                 </div>
                 <div>
                   <label className="block text-[10px] font-bold text-dark-400 uppercase tracking-widest mb-1.5 ml-1">Git Repository URL (Optional)</label>
                   <input 
                     type="text" 
                     value={gitRepo}
                     onChange={(e) => setGitRepo(e.target.value)}
                     placeholder="e.g. https://github.com/user/boilerplate.git"
                     className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500/40 focus:border-accent-500/30 text-gray-100 placeholder-dark-500 transition-all"
                   />
                 </div>
                 <div>
                   <label className="block text-[10px] font-bold text-dark-400 uppercase tracking-widest mb-1.5 ml-1">Initial Prompt *</label>
                   <textarea 
                     value={prompt}
                     onChange={(e) => setPrompt(e.target.value)}
                     placeholder="Describe the software you want the agents to build..."
                     rows={3}
                     className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500/40 focus:border-accent-500/30 text-gray-100 placeholder-dark-500 resize-none transition-all"
                     required
                   />
                 </div>
                 <button 
                    type="submit"
                    disabled={!prompt.trim() || !projectName.trim()}
                    className="w-full mt-4 bg-accent-600 hover:bg-accent-500 text-white font-semibold py-3 px-4 rounded-xl shadow-lg shadow-accent-500/15 transition-all active:scale-[0.98] disabled:opacity-40 flex justify-center items-center space-x-2"
                 >
                   <span>Initialize Project</span>
                   <Send size={16} />
                 </button>
               </form>
            </div>
          )}

        {auditLogs.length === 0 && (runState !== 'idle' || runId) && (
          <div className="flex flex-col items-center justify-center p-20 opacity-40 animate-float-in">
            <div className="w-8 h-8 border-2 border-accent-500 border-t-transparent rounded-full animate-spin mb-4" />
            <span className="text-[10px] font-bold uppercase tracking-widest">
              {runState === 'starting' ? 'Initializing Workflow...' : 'Hydrating Run State...'}
            </span>
          </div>
        )}

        {/* HITL Forms */}
        <AnimatePresence>
          {hitlRequest && (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="mt-6 glass p-5 rounded-2xl border border-accent-500/20 shadow-xl shadow-accent-500/5 relative overflow-hidden"
            >
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-accent-500 to-purple-500 animate-gradient-x" />
              
              <h3 className="text-accent-400 font-bold mb-4 flex items-center space-x-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-accent-500"></span>
                </span>
                <span className="text-sm">Human-in-the-Loop Approval Required</span>
              </h3>
              
              {hitlRequest.type === 'PM_APPROVAL' && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-300">The PM generated user stories. Select one to proceed:</p>
                  <div className="space-y-2">
                    {hitlRequest.stories?.map((s, idx) => (
                      <motion.label 
                        key={idx} 
                        whileHover={{ x: 4 }}
                        className={`flex items-start space-x-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                        selectedStory === idx ? 'bg-accent-500/10 border-accent-500/30' : 'bg-dark-900 border-dark-700/50 hover:border-dark-600'
                      }`}>
                        <input 
                          type="radio" 
                          name="pm_story" 
                          className="mt-1 shrink-0 accent-accent-500" 
                          checked={selectedStory === idx}
                          onChange={() => setSelectedStory(idx)}
                        />
                        <div>
                          <div className="text-sm font-bold text-gray-200">{s.title}</div>
                          <div className="text-xs text-dark-400 mt-1 leading-relaxed">{s.description}</div>
                        </div>
                      </motion.label>
                    ))}
                  </div>
                </div>
              )}
              
              {hitlRequest.type === 'MIGRATION_APPROVAL' && (
                <div className="space-y-4 mt-2">
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 space-y-3">
                    <div className="flex items-center space-x-2 text-red-400 font-bold text-xs uppercase tracking-wider">
                      <AlertTriangle size={14} />
                      <span>Stack Conflict Detected</span>
                    </div>
                    <p className="text-sm text-gray-300">The Architect found a conflict with the existing project tech stack. Please select a migration path:</p>
                    <div className="space-y-2">
                       {hitlRequest.conflict_resolutions?.map((res: string, i: number) => (
                         <label key={i} className={`flex items-start space-x-2 p-3 rounded-lg border cursor-pointer transition-all ${
                            selectedResolution === i ? 'bg-red-500/10 border-red-500/30' : 'bg-dark-900 border-dark-700/50 hover:border-dark-600'
                         }`}>
                           <input 
                             type="radio" 
                             name="resolution" 
                             checked={selectedResolution === i}
                             onChange={() => setSelectedResolution(i)}
                             className="mt-0.5 accent-red-500"
                           />
                           <span className="text-xs text-gray-200">{res}</span>
                         </label>
                       ))}
                    </div>
                  </div>
                </div>
              )}

              {hitlRequest.type === 'ARCHITECT_APPROVAL' && (
                <div className="space-y-4 mt-2">
                  <p className="text-sm text-gray-300">Architect proposed a technical design. Review:</p>
                  
                  <div className="p-4 bg-dark-900 rounded-xl border border-dark-700/50">
                    <div className="flex flex-col mb-3 pb-2 border-b border-dark-700/30">
                      <span className="text-[10px] font-bold text-accent-400 uppercase tracking-widest mb-1">Technical Stack</span>
                      <div className="flex flex-wrap gap-1">
                        {hitlRequest.architectOutput?.techStack?.map((t: string, i: number) => (
                          <span key={i} className="text-[10px] font-mono text-dark-400 bg-dark-850 px-2 py-0.5 rounded border border-dark-700/50">
                            {t}
                          </span>
                        )) || <span className="text-xs text-dark-500">Not specified</span>}
                      </div>
                    </div>
                    
                    <div className="mb-4">
                      <span className="text-[10px] font-bold text-dark-500 uppercase tracking-widest block mb-2">Schema Suggestions</span>
                      <div className="text-sm text-gray-200 bg-dark-850 p-3 rounded-lg border border-dark-700/30 italic">
                        {hitlRequest.architectOutput?.schemaSuggestions || 'No suggestions provided.'}
                      </div>
                    </div>

                    <div>
                      <span className="text-[10px] font-bold text-dark-500 uppercase tracking-widest block mb-2">Planned Files</span>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-2">
                        {hitlRequest.architectOutput?.instructions?.map((inst, i) => (
                          <div key={i} className="bg-dark-850 rounded-lg p-2.5 border border-dark-700/50">
                            <div className="text-xs font-bold text-accent-400 font-mono mb-0.5">{inst.file}</div>
                            <div className="text-[11px] text-dark-400 leading-relaxed">{inst.description}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {hitlRequest.type === 'USER_INTERVENTION' && (
                <div className="space-y-3 mt-2">
                  <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4">
                    <div className="flex items-center space-x-2 text-amber-400 font-bold text-xs uppercase tracking-wider mb-2">
                      <MessageCircle size={14} />
                      <span>User Intervention Required</span>
                    </div>
                    <p className="text-sm text-gray-300">{hitlRequest.message || 'Max retries exceeded. Provide guidance or abort.'}</p>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-dark-400 uppercase tracking-widest mb-1.5 ml-1">Guidance / Instructions</label>
                    <textarea 
                      value={interventionText}
                      onChange={(e) => setInterventionText(e.target.value)}
                      placeholder="Provide specific instructions for the fixer agent, or type 'abort' to cancel..."
                      rows={3}
                      className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40 text-gray-100 placeholder-dark-500 resize-none transition-all"
                    />
                  </div>
                </div>
              )}

              {feedbackMode === 'revise' && (
                <motion.div 
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  className="mt-4 pt-4 border-t border-dark-700/30"
                >
                  <label className="block text-[10px] font-bold text-dark-400 uppercase tracking-widest mb-1.5 ml-1">Revision Instructions</label>
                  <textarea 
                    value={revisionText}
                    onChange={(e) => setRevisionText(e.target.value)}
                    placeholder="e.g. Use PostgreSQL instead of SQLite..."
                    rows={3}
                    className="w-full bg-dark-900 border border-dark-700/50 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500/40 text-gray-100 placeholder-dark-500 resize-none transition-all"
                    autoFocus
                  />
                </motion.div>
              )}

              <div className="flex space-x-3 mt-5 pt-4 border-t border-dark-700/30">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                     if (feedbackMode === 'revise') {
                        if (!revisionText.trim()) return;
                        onHitlResponse('REVISE', { tweak: revisionText.trim() });
                        setRevisionText('');
                        setFeedbackMode('none');
                        return;
                     }
                     const data: Record<string, string | number> = {};
                     if (hitlRequest.type === 'PM_APPROVAL') data.storyIndex = selectedStory;
                     if (hitlRequest.type === 'MIGRATION_APPROVAL') data.resolutionIndex = selectedResolution;
                     if (hitlRequest.type === 'USER_INTERVENTION') {
                       onHitlResponse('INTERVENTION', { guidance: interventionText });
                       setInterventionText('');
                       return;
                     }
                     onHitlResponse('APPROVE', data);
                  }}
                  className="bg-accent-600 hover:bg-accent-500 text-white px-5 py-2 rounded-xl text-sm font-semibold transition-all shadow-md active:scale-[0.97]"
                >
                  {feedbackMode === 'revise' ? 'Submit Revision' : (hitlRequest.type === 'USER_INTERVENTION' ? 'Send Guidance' : 'Approve')}
                </motion.button>

                {feedbackMode === 'none' && hitlRequest.type !== 'USER_INTERVENTION' && (
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setFeedbackMode('revise')}
                    className="bg-transparent text-dark-400 hover:text-accent-400 hover:bg-accent-500/10 px-5 py-2 rounded-xl text-sm font-semibold transition-all active:scale-[0.97] border border-dark-700/50 hover:border-accent-500/30"
                  >
                    Revise
                  </motion.button>
                )}

                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    if (feedbackMode === 'revise') {
                      setFeedbackMode('none');
                      setRevisionText('');
                      return;
                    }
                    if (hitlRequest.type === 'USER_INTERVENTION') {
                      onHitlResponse('INTERVENTION', { guidance: 'abort' });
                      return;
                    }
                    onHitlResponse('REJECT');
                  }}
                  className="bg-transparent text-dark-400 hover:text-red-400 hover:bg-red-500/10 px-5 py-2 rounded-xl text-sm font-semibold transition-all active:scale-[0.97] border border-dark-700/50 hover:border-red-500/30"
                >
                  {feedbackMode === 'revise' ? 'Cancel' : (hitlRequest.type === 'USER_INTERVENTION' ? 'Abort' : 'Regenerate')}
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Footer */}
      {!(auditLogs.length === 0 && runState === 'idle') && (
        <div className="p-3 glass border-t border-dark-700/50 shrink-0">
          {runState === 'done' || runState === 'cancelled' || runState === 'failed' ? (
            <div className="flex justify-center">
               <button 
                 onClick={onReset}
                 className="bg-accent-600 hover:bg-accent-500 text-white px-6 py-2.5 rounded-xl text-sm font-semibold transition-all shadow-md active:scale-[0.97]"
               >
                 Start Another Project
               </button>
            </div>
          ) : (
             <div className="flex items-center justify-center py-1">
                <span className="text-xs font-semibold text-dark-400 flex items-center gap-2">
                   {runState.startsWith('awaiting_') ? (
                     <>
                       <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                       Waiting for human input...
                     </>
                   ) : (
                     <>
                       <span className="w-2 h-2 rounded-full bg-accent-500 animate-pulse" />
                       {runState === 'starting' ? 'Starting workflow...' : 'Workflow in progress...'}
                     </>
                   )}
                </span>
             </div>
          )}
        </div>
      )}
    </div>
  );
};