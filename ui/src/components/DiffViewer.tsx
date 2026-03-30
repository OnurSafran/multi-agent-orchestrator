import React, { useEffect, useState } from 'react';
import ReactDiffViewer, { DiffMethod } from 'react-diff-viewer-continued';
import { X, RefreshCw, FileCode } from 'lucide-react';

interface FileDiff {
  filepath: string;
  oldContent: string;
  newContent: string;
}

interface DiffViewerProps {
  runId: string;
  onClose: () => void;
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

/**
 * Parses a raw `git diff` output into per-file old/new content pairs.
 * Each diff hunk starts with `diff --git a/... b/...` and contains unified diff format.
 */
function parseGitDiff(rawDiff: string): FileDiff[] {
  const files: FileDiff[] = [];
  const diffBlocks = rawDiff.split(/^diff --git /m).filter(Boolean);

  for (const block of diffBlocks) {
    const lines = block.split('\n');
    
    // Improved path extraction: Look for --- a/ or +++ b/ lines first
    let filepath = 'unknown';
    const oldPathLine = lines.find(l => l.startsWith('--- a/'));
    const newPathLine = lines.find(l => l.startsWith('+++ b/'));
    
    if (newPathLine && newPathLine !== '+++ b/dev/null') {
      filepath = newPathLine.slice(6);
    } else if (oldPathLine && oldPathLine !== '--- a/dev/null') {
      filepath = oldPathLine.slice(6);
    } else {
      // Fallback to diff --git header if no ---/+++ lines (e.g. empty file or mode change only)
      const headerMatch = lines[0]?.match(/a\/(.+)\s+b\/(.+)/);
      // If we have a fallback, try to be smart about the split
      if (headerMatch) {
         // Logic: if it's "a/path b/path", we split at " b/"
         // This is still slightly brittle but better with the ---/+++ primary check
         filepath = headerMatch[2] || headerMatch[1] || 'unknown';
      }
    }

    const oldLines: string[] = [];
    const newLines: string[] = [];
    let inHunk = false;

    for (const line of lines) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (!inHunk) continue;

      if (line.startsWith('-')) {
        oldLines.push(line.slice(1));
      } else if (line.startsWith('+')) {
        newLines.push(line.slice(1));
      } else if (line.startsWith(' ') || line === '') {
        // Context line
        oldLines.push(line.length > 0 ? line.slice(1) : '');
        newLines.push(line.length > 0 ? line.slice(1) : '');
      }
    }

    // If no hunks were found (e.g. mode change only), we still want the file in the list
    files.push({
      filepath,
      oldContent: oldLines.join('\n'),
      newContent: newLines.join('\n'),
    });
  }

  return files;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ runId, onClose }) => {
  const [fileDiffs, setFileDiffs] = useState<FileDiff[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(new Set());

  const fetchDiff = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/runs/${runId}/diff`);
      if (!res.ok) throw new Error('Failed to fetch diff');
      const data = await res.json();
      const raw = data.diff || '';
      const parsed = parseGitDiff(raw);
      setFileDiffs(parsed);
      // Expand all by default
      setExpandedFiles(new Set(parsed.map(f => f.filepath)));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDiff();
  }, [runId]);

  const toggleFile = (filepath: string) => {
    setExpandedFiles(prev => {
      const next = new Set(prev);
      if (next.has(filepath)) next.delete(filepath);
      else next.add(filepath);
      return next;
    });
  };

  return (
    <div className="absolute inset-0 z-[60] bg-dark-950/95 backdrop-blur-sm flex flex-col animate-float-in">
      <div className="flex items-center justify-between px-6 py-4 border-b border-dark-700 glass">
        <div className="flex items-center space-x-3">
          <div className="p-1.5 bg-accent-500/20 rounded-lg">
            <FileCode size={18} className="text-accent-400" />
          </div>
          <h2 className="text-lg font-bold text-gray-100">Code Diff</h2>
          <span className="text-xs text-dark-400 font-mono bg-dark-800 px-2 py-0.5 rounded">base..latest</span>
          {fileDiffs.length > 0 && (
            <span className="text-xs text-accent-400 font-semibold">{fileDiffs.length} file{fileDiffs.length !== 1 ? 's' : ''} changed</span>
          )}
        </div>
        <div className="flex items-center space-x-3">
          <button 
            onClick={fetchDiff}
            className="flex items-center space-x-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-dark-700 hover:bg-dark-600 text-gray-300 transition-colors"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button 
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-dark-700 text-gray-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>
      </div>
      
      <div className="flex-1 overflow-auto p-6 space-y-4">
        {loading && fileDiffs.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-gray-500">
            <RefreshCw size={24} className="animate-spin mb-4" />
            <p>Gathering diffs from workspace...</p>
          </div>
        )}
        
        {error && (
          <div className="h-full flex flex-col items-center justify-center text-red-400 p-8 text-center">
            <X size={32} className="mb-4 text-red-500" />
            <p className="font-bold text-lg mb-2">Failed to load diff</p>
            <p className="text-sm border border-red-500/30 bg-red-500/10 p-4 rounded-lg">{error}</p>
          </div>
        )}

        {!loading && !error && fileDiffs.length === 0 && (
          <div className="h-full flex items-center justify-center text-gray-500">
            <p>No changes detected between base and latest commits.</p>
          </div>
        )}

        {fileDiffs.map((fileDiff) => (
          <div key={fileDiff.filepath} className="rounded-xl overflow-hidden border border-dark-700 shadow-lg">
            <div 
              onClick={() => toggleFile(fileDiff.filepath)}
              className="flex items-center justify-between px-4 py-2.5 bg-dark-800 border-b border-dark-700 cursor-pointer hover:bg-dark-700 transition-colors"
            >
              <div className="flex items-center space-x-2">
                <FileCode size={14} className="text-accent-400" />
                <span className="text-sm font-mono font-medium text-gray-200">{fileDiff.filepath}</span>
              </div>
              <span className="text-xs text-dark-400">{expandedFiles.has(fileDiff.filepath) ? '▼' : '▶'}</span>
            </div>
            {expandedFiles.has(fileDiff.filepath) && (
              <ReactDiffViewer 
                oldValue={fileDiff.oldContent} 
                newValue={fileDiff.newContent} 
                splitView={true} 
                useDarkTheme={true}
                compareMethod={DiffMethod.LINES}
                renderContent={(source: string) => <pre style={{ display: 'inline' }}>{source}</pre>}
                styles={{
                  variables: {
                    dark: {
                      diffViewerBackground: '#121218',
                      diffViewerColor: '#E5E7EB',
                      addedBackground: '#064e3b',
                      addedColor: '#34d399',
                      removedBackground: '#7f1d1d',
                      removedColor: '#f87171',
                      wordAddedBackground: '#065f46',
                      wordRemovedBackground: '#991b1b',
                      addedGutterBackground: '#064e3b',
                      removedGutterBackground: '#7f1d1d',
                      gutterBackground: '#1E1E28',
                      gutterBackgroundDark: '#121218',
                      emptyLineBackground: '#121218'
                    }
                  }
                }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
