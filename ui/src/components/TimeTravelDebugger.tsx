import React, { useState } from 'react';
import { Clock } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { AuditLogEntry } from './AuditTrail.js';

interface TimeTravelDebuggerProps {
  auditLogs: AuditLogEntry[];
  runId: string;
  onTimeTravel: (stepId: string | null, files?: { filepath: string, content: string }[]) => void;
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export const TimeTravelDebugger: React.FC<TimeTravelDebuggerProps> = ({ auditLogs, runId, onTimeTravel }) => {
  const snapshots = auditLogs.filter(log => log.artifactsModified && log.artifactsModified.length > 0);
  const [currentIndex, setCurrentIndex] = useState<number>(snapshots.length - 1);
  const [isActive, setIsActive] = useState(false);
  const [loading, setLoading] = useState(false);

  const loadSnapshot = async (index: number) => {
    if (index >= 0 && snapshots[index]) {
      setLoading(true);
      const stepId = snapshots[index].stepId;
      try {
        const res = await fetch(`${API_URL}/api/runs/${runId}/history/${stepId}/files`);
        if (!res.ok) throw new Error('Network response was not ok');
        const data = await res.json();
        const tree: string[] = data.files || [];
        
        const filePromises = tree.map(async (filepath) => {
          const contentRes = await fetch(`${API_URL}/api/runs/${runId}/history/${stepId}/files/${encodeURIComponent(filepath)}`);
          const contentData = await contentRes.json();
          return { filepath, content: contentData.content || '' };
        });
        const files = await Promise.all(filePromises);
        onTimeTravel(stepId, files);
      } catch (e) {
        console.error("Time travel failed:", e);
      } finally {
        setLoading(false);
      }
    }
  };

  const handleSliderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const idx = parseInt(e.target.value);
    setIsActive(true);
    setCurrentIndex(idx);
    await loadSnapshot(idx);
  };

  const handleDeactivate = () => {
    setIsActive(false);
    setCurrentIndex(snapshots.length - 1);
    onTimeTravel(null);
  };

  if (snapshots.length === 0) return null;

  const currentSnapshot = isActive && snapshots[currentIndex] ? snapshots[currentIndex] : null;

  return (
    <AnimatePresence>
      <motion.div 
        initial={{ opacity: 0, y: 50, x: '-50%' }}
        animate={{ opacity: 1, y: 0, x: '-50%' }}
        exit={{ opacity: 0, y: 50, x: '-50%' }}
        className="absolute bottom-20 left-1/2 glass border border-accent-500/20 shadow-2xl shadow-accent-500/10 px-5 py-3 rounded-2xl flex items-center space-x-5 z-40"
      >
        <div className="flex items-center space-x-2">
          <Clock size={16} className={isActive ? "text-accent-400" : "text-dark-400"} />
          <span className="text-[10px] font-bold uppercase tracking-widest text-gray-300">Time Travel</span>
        </div>
        
        <div className="flex items-center space-x-3">
          <input 
            type="range" 
            min="0" 
            max={snapshots.length - 1} 
            value={isActive ? currentIndex : snapshots.length - 1}
            onChange={handleSliderChange}
            className="w-40 accent-accent-500 cursor-pointer"
          />
          <div className="flex flex-col items-center min-w-[4rem]">
            <span className="text-[10px] font-mono text-dark-400">
              {isActive ? currentIndex + 1 : snapshots.length} / {snapshots.length}
            </span>
            {currentSnapshot && (
              <span className="text-[9px] font-bold text-accent-400 uppercase tracking-wider truncate max-w-[8rem]">
                {currentSnapshot.agentRole}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center space-x-2 border-l border-dark-700/50 pl-4">
          {isActive ? (
            <button onClick={handleDeactivate} className="text-[10px] bg-red-500/15 text-red-400 hover:bg-red-500/25 px-3 py-1.5 rounded-full transition-colors font-bold tracking-wide">
              Live View
            </button>
          ) : (
            <button onClick={() => { setIsActive(true); loadSnapshot(currentIndex); }} className="text-[10px] bg-accent-500/15 text-accent-400 hover:bg-accent-500/25 px-3 py-1.5 rounded-full transition-colors font-bold tracking-wide">
              Explore
            </button>
          )}
        </div>
        {loading && <div className="absolute -top-1.5 -right-1.5 w-3 h-3 rounded-full bg-accent-400 animate-ping" />}
      </motion.div>
    </AnimatePresence>
  );
};
