import React from 'react';
import { 
  User, 
  Cpu, 
  CheckCircle2, 
  Clock, 
  FileCode, 
  ShieldCheck, 
  Settings,
  Undo2,
  Tag,
  Wrench,
  FlaskConical,
  Play
} from 'lucide-react';

export interface AuditLogEntry {
  stepId: string;
  runId: string;
  timestamp: number;
  agentRole: string;
  actionSummary: string;
  userAction?: 'APPROVED' | 'DENIED' | 'REVISED';
  artifactsModified: string[];
}

interface AuditTrailProps {
  logs: AuditLogEntry[];
  onRollback?: (stepId: string) => void;
  isRollbackLocked?: boolean;
}

const getRoleIcon = (role: string) => {
  switch (role.toUpperCase()) {
    case 'PM':
      return <User size={14} className="text-blue-400" />;
    case 'ARCHITECT':
      return <ShieldCheck size={14} className="text-purple-400" />;
    case 'DEVELOPER':
      return <FileCode size={14} className="text-amber-400" />;
    case 'REVIEWER':
      return <CheckCircle2 size={14} className="text-green-400" />;
    case 'TESTER':
      return <FlaskConical size={14} className="text-rose-400" />;
    case 'FIXER':
      return <Wrench size={14} className="text-orange-400" />;
    case 'CI/CD':
      return <Play size={14} className="text-cyan-400" />;
    case 'SYSTEM':
      return <Settings size={14} className="text-dark-400" />;
    default:
      return <Cpu size={14} className="text-accent-400" />;
  }
};

const getRoleColor = (role: string) => {
  switch (role.toUpperCase()) {
    case 'PM': return 'border-l-blue-500/50 bg-blue-500/5';
    case 'ARCHITECT': return 'border-l-purple-500/50 bg-purple-500/5';
    case 'DEVELOPER': return 'border-l-amber-500/50 bg-amber-500/5';
    case 'REVIEWER': return 'border-l-green-500/50 bg-green-500/5';
    case 'TESTER': return 'border-l-rose-500/50 bg-rose-500/5';
    case 'FIXER': return 'border-l-orange-500/50 bg-orange-500/5';
    case 'CI/CD': return 'border-l-cyan-500/50 bg-cyan-500/5';
    case 'SYSTEM': return 'border-l-dark-500/50 bg-dark-800/50';
    default: return 'border-l-accent-500/50 bg-accent-500/5';
  }
};

export const AuditTrail: React.FC<AuditTrailProps> = ({ logs, onRollback, isRollbackLocked }) => {
  if (logs.length === 0) return null;

  const extractRevisionHash = (stepId: string) => {
    const parts = stepId.split('-');
    const suffix = parts.length > 1 ? parts.pop() : stepId;
    return suffix?.slice(-6).toUpperCase() || 'HEAD';
  };

  return (
    <div className="space-y-2">
      {logs.map((log, idx) => {
        // Intercept SYSTEM roles handling CI/CD to display the accurate pipeline icon format 
        const displayRole = (log.agentRole === 'SYSTEM' && log.actionSummary.includes('CI/CD')) 
          ? 'CI/CD' 
          : log.agentRole;

        return (
          <div 
            key={log.stepId} 
            className={`group relative pl-4 border-l-2 ${getRoleColor(displayRole)} py-2.5 pr-3 rounded-r-lg transition-all hover:border-l-[3px] animate-float-in`}
            style={{ animationDelay: `${Math.min(idx * 30, 300)}ms` }}
          >
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center space-x-2">
                <span className="p-1 rounded bg-dark-900/80 border border-dark-700/50 shadow-sm">
                  {getRoleIcon(displayRole)}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-dark-400">
                  {displayRole}
                </span>
                {log.userAction && (
                  <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase ${
                    log.userAction === 'APPROVED' ? 'bg-green-500/20 text-green-400' : 
                    log.userAction === 'DENIED' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                  }`}>
                    {log.userAction}
                  </span>
                )}
                <div className="flex items-center space-x-1 px-1.5 py-0.5 bg-dark-850 border border-dark-700/50 rounded text-[8px] font-mono text-dark-400">
                  <Tag size={7} />
                  <span>REV-{extractRevisionHash(log.stepId)}</span>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                {onRollback && log.agentRole !== 'SYSTEM' && (
                  <button 
                    onClick={() => onRollback(log.stepId)}
                    disabled={isRollbackLocked}
                    className="opacity-0 group-hover:opacity-100 transition-opacity p-1 hover:bg-red-500/20 hover:text-red-400 text-dark-500 rounded disabled:opacity-0"
                    title="Rollback to this step"
                  >
                    <Undo2 size={12} />
                  </button>
                )}
                <div className="flex items-center space-x-1 text-dark-500 text-[9px] font-mono">
                  <Clock size={9} />
                  <span>{new Date(log.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                </div>
              </div>
            </div>
            
            <div className="text-sm text-gray-200 leading-relaxed font-medium pl-7">
              {log.actionSummary}
            </div>

            {log.artifactsModified.length > 0 && (
              <div className="mt-1.5 pl-7 flex flex-wrap gap-1">
                {log.artifactsModified.map((file, i) => (
                  <span key={i} className="text-[9px] bg-dark-850 text-dark-400 px-1.5 py-0.5 rounded border border-dark-700/50 font-mono">
                    {file}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};