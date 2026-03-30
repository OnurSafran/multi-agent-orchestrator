import React from 'react';
import { CheckCircle2, XCircle, ArrowRight, Activity } from 'lucide-react';
import type { AuditLogEntry } from './AuditTrail';

interface ControlHeaderProps {
  connected: boolean;
  runState: string;
  auditLogs?: AuditLogEntry[];
}

const PIPELINE_STEPS = [
  { id: 'pm', label: 'PM', color: 'blue' },
  { id: 'architect', label: 'Architect', color: 'purple' },
  { id: 'developer', label: 'Developer', color: 'amber' },
  { id: 'reviewer', label: 'Reviewer', color: 'green' },
  { id: 'tester', label: 'Tester', color: 'rose' },
  { id: 'ci_cd_executor', label: 'CI/CD', color: 'cyan' },
  { id: 'fixer', label: 'Fixer', color: 'orange' },
];

export const ControlHeader: React.FC<ControlHeaderProps> = ({ connected, runState, auditLogs }) => {
  const getActiveStepId = () => {
    // If the workflow failed or was cancelled, trace back to the last active step using the audit logs 
    // to maintain the UI visual state of exactly how far the pipeline reached.
    if (runState === 'failed' || runState === 'cancelled') {
       if (auditLogs && auditLogs.length > 0) {
          const lastLog = auditLogs[auditLogs.length - 1];
          const role = lastLog.agentRole.toUpperCase();
          if (role === 'PM') return 'pm';
          if (role === 'ARCHITECT') return 'architect';
          if (role === 'DEVELOPER') return 'developer';
          if (role === 'REVIEWER') return 'reviewer';
          if (role === 'TESTER') return 'tester';
          if (role === 'FIXER') return 'fixer';
          if (role === 'SYSTEM' && lastLog.actionSummary.includes('CI/CD')) return 'ci_cd_executor';
       }
       return '';
    }

    if (runState.includes('pm') || runState.includes('repository_analyzer')) return 'pm';
    if (runState.includes('architect') || runState.includes('migration')) return 'architect';
    if (runState.includes('deploy') || runState.includes('ci_cd') || runState.includes('ci-cd')) return 'ci_cd_executor';
    if (runState === 'reviewer') return 'reviewer'; 
    if (runState === 'fixer' || runState === 'awaiting_user_intervention') return 'fixer';
    if (runState === 'idle' || runState === 'done') return '';
    if (runState === 'restoring_rollback' || runState === 'starting') return '';
    return runState; // developer, tester, etc
  };
  
  const activeStep = getActiveStepId();
  
  let activeIndex = PIPELINE_STEPS.findIndex(s => s.id === activeStep);
  if (runState === 'done') {
    activeIndex = PIPELINE_STEPS.length;
  }

  const getStateLabel = () => {
    if (runState === 'idle') return 'Idle';
    if (runState === 'starting') return 'Starting...';
    if (runState === 'done') return 'Complete';
    if (runState === 'cancelled') return 'Cancelled';
    if (runState === 'failed') return 'Failed';
    if (runState === 'restoring_rollback') return 'Rolling Back...';
    return runState.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  };

  const getStateBadgeColor = () => {
    if (runState === 'done') return 'bg-green-500/10 text-green-400 border-green-500/20';
    if (runState === 'failed') return 'bg-red-500/10 text-red-400 border-red-500/20';
    if (runState === 'cancelled') return 'bg-gray-500/10 text-gray-400 border-gray-500/20';
    if (runState.startsWith('awaiting_')) return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
    if (runState === 'restoring_rollback' || runState === 'starting') return 'bg-purple-500/10 text-purple-400 border-purple-500/20';
    if (runState === 'idle') return 'bg-dark-700 text-dark-400 border-dark-600';
    return 'bg-accent-500/10 text-accent-400 border-accent-500/20';
  };

  return (
    <header className="h-14 shrink-0 flex items-center px-6 glass border-b border-dark-700/50 z-10 relative">
      <div className="flex items-center space-x-4 w-56 shrink-0">
        <div className="flex items-center space-x-2">
          <div className="p-1 bg-accent-500/20 rounded">
            <Activity size={16} className="text-accent-400" />
          </div>
          <h1 className="text-base font-bold tracking-tight text-gray-100">
            Orchestrator
          </h1>
        </div>
        <div className={`flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
          connected ? 'bg-green-500/10 text-green-400 border-green-500/20' : 'bg-red-500/10 text-red-400 border-red-500/20'
        }`}>
          {connected ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
          <span>{connected ? 'Live' : 'Off'}</span>
        </div>
      </div>
      
      {/* Pipeline Progress */}
      <div className="flex-1 flex items-center justify-center space-x-1">
        {PIPELINE_STEPS.map((step, idx) => {
          const isActive = step.id === activeStep;
          const isPast = activeIndex > -1 && idx < activeIndex;
          
          return (
            <React.Fragment key={step.id}>
              <div className={`flex items-center justify-center px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide transition-all duration-500 ${
                isActive ? 'bg-accent-500 text-white shadow-lg shadow-accent-500/30 scale-110 animate-pulse-glow' 
                : isPast ? 'bg-accent-500/20 text-accent-300' 
                : 'bg-dark-850 border border-dark-700 text-dark-400'
              }`}>
                {step.label}
              </div>
              {idx < PIPELINE_STEPS.length - 1 && (
                <ArrowRight size={10} className={`transition-colors duration-300 ${isPast || isActive ? 'text-accent-500/60' : 'text-dark-700'}`} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* State Badge */}
      <div className="w-56 shrink-0 flex justify-end">
        <span className={`text-[10px] font-bold uppercase tracking-wider px-3 py-1 rounded-full border ${getStateBadgeColor()}`}>
          {getStateLabel()}
        </span>
      </div>
    </header>
  );
};