import React, { useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import { FileCode, FolderClosed, FileText, ChevronRight, ChevronDown, X } from 'lucide-react';

interface FileNode {
  filepath: string;
  content: string;
}

interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  children: Map<string, TreeNode>;
  content?: string;
}

interface WorkspaceExplorerProps {
  socket: Socket | null;
  initialFiles?: { filepath: string, content: string }[];
  isTimeTravel?: boolean;
  timeTravelFiles?: { filepath: string, content: string }[];
}

function buildTree(files: FileNode[]): TreeNode {
  const root: TreeNode = { name: '', fullPath: '', isDir: true, children: new Map() };
  
  for (const file of files) {
    const parts = file.filepath.split('/').filter(Boolean);
    let current = root;
    
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const isLast = i === parts.length - 1;
      
      if (!current.children.has(part)) {
        current.children.set(part, {
          name: part,
          fullPath: parts.slice(0, i + 1).join('/'),
          isDir: !isLast,
          children: new Map(),
          ...(isLast ? { content: file.content } : {}),
        });
      }
      current = current.children.get(part)!;
    }
  }
  
  return root;
}

const TreeEntry: React.FC<{ node: TreeNode; depth: number; onSelect: (node: TreeNode) => void; selectedPath: string | null }> = ({ node, depth, onSelect, selectedPath }) => {
  const [expanded, setExpanded] = useState(depth < 2);

  if (node.isDir) {
    const children = Array.from(node.children.values()).sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return (
      <div>
        <div
          onClick={() => setExpanded(!expanded)}
          className="flex items-center space-x-1.5 px-2 py-1 rounded-md cursor-pointer text-dark-400 hover:bg-dark-700/50 hover:text-gray-300 transition-colors"
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <FolderClosed size={13} className="text-accent-400/60" />
          <span className="text-[12px] font-medium truncate">{node.name}</span>
        </div>
        {expanded && children.map(child => (
          <TreeEntry key={child.fullPath} node={child} depth={depth + 1} onSelect={onSelect} selectedPath={selectedPath} />
        ))}
      </div>
    );
  }

  const isTs = /\.(ts|tsx|js|jsx)$/.test(node.name);
  const isSelected = selectedPath === node.fullPath;
  
  return (
    <div 
      onClick={() => onSelect(node)}
      className={`flex items-center space-x-1.5 px-2 py-1 rounded-md cursor-pointer text-[12px] transition-colors ${
        isSelected ? 'bg-accent-500/15 text-accent-300' : 'text-gray-400 hover:bg-dark-700/50 hover:text-gray-200'
      }`}
      style={{ paddingLeft: `${depth * 12 + 8}px` }}
      title={node.fullPath}
    >
      {isTs ? <FileCode size={13} className="text-blue-400/70 shrink-0" /> : <FileText size={13} className="text-dark-400 shrink-0" />}
      <span className="truncate">{node.name}</span>
    </div>
  );
};

export const WorkspaceExplorer: React.FC<WorkspaceExplorerProps> = ({ socket, initialFiles = [], isTimeTravel = false, timeTravelFiles = [] }) => {
  const [files, setFiles] = useState<FileNode[]>([]);
  const [workspace, setWorkspace] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<TreeNode | null>(null);

  useEffect(() => {
    if (initialFiles.length > 0) {
      setFiles(initialFiles);
    }
  }, [initialFiles]);

  useEffect(() => {
    if (!socket) return;

    const handleFileWritten = (data: { filepath: string, content: string }) => {
      setFiles(prev => {
        const exists = prev.find(f => f.filepath === data.filepath);
        if (exists) {
          return prev.map(f => f.filepath === data.filepath ? data : f);
        }
        return [...prev, data].sort((a, b) => a.filepath.localeCompare(b.filepath));
      });
    };

    const handleWorkspaceCreated = (data: { workspacePath: string }) => {
      setWorkspace(data.workspacePath);
      setFiles([]);
      setSelectedFile(null);
    };

    const handleDisconnect = () => {
      setFiles([]);
      setWorkspace('');
      setSelectedFile(null);
    };

    socket.on('FILE_WRITTEN', handleFileWritten);
    socket.on('WORKSPACE_CREATED', handleWorkspaceCreated);
    socket.on('disconnect', handleDisconnect);

    return () => {
      socket.off('FILE_WRITTEN', handleFileWritten);
      socket.off('WORKSPACE_CREATED', handleWorkspaceCreated);
      socket.off('disconnect', handleDisconnect);
    };
  }, [socket]);

  const activeFiles = isTimeTravel ? timeTravelFiles : files;
  const tree = React.useMemo(() => buildTree(activeFiles), [activeFiles]);

  const handleSelect = (node: TreeNode) => {
    setSelectedFile(node);
  };

  return (
    <aside className="w-60 shrink-0 flex flex-col bg-dark-900 border-r border-dark-700/50 relative z-0">
      <div className="px-3 py-2.5 border-b border-dark-700/50 text-[10px] font-bold text-dark-400 uppercase tracking-widest flex items-center justify-between">
        <span>Explorer</span>
        <FolderClosed size={12} className="text-dark-500" />
      </div>
      
      {workspace && (
        <div className="px-3 py-1.5 text-[9px] text-dark-500 font-mono truncate border-b border-dark-700/30 bg-dark-950/50">
          {workspace.split('/').pop()}
        </div>
      )}
      
      {isTimeTravel && (
        <div className="px-3 py-1.5 bg-accent-900/30 text-accent-400 text-[9px] font-bold tracking-widest uppercase border-b border-accent-500/20 text-center">
          Historic State
        </div>
      )}

      <div className="flex-1 py-1 overflow-y-auto">
        {activeFiles.length === 0 ? (
          <div className="p-3 text-dark-500 text-xs">No files...</div>
        ) : (
          Array.from(tree.children.values())
            .sort((a, b) => {
              if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
              return a.name.localeCompare(b.name);
            })
            .map(node => (
              <TreeEntry key={node.fullPath} node={node} depth={0} onSelect={handleSelect} selectedPath={selectedFile?.fullPath || null} />
            ))
        )}
      </div>

      {/* File Preview Popover */}
      {selectedFile && !selectedFile.isDir && (
        <div className="absolute bottom-0 left-full ml-1 w-[28rem] h-96 bg-dark-850 border border-dark-700/50 rounded-xl shadow-2xl z-50 flex flex-col overflow-hidden animate-float-in">
          <div className="px-4 py-2 bg-dark-900 border-b border-dark-700/50 flex justify-between items-center">
             <span className="text-xs font-mono text-gray-300 truncate">{selectedFile.fullPath}</span>
             <button onClick={() => setSelectedFile(null)} className="text-dark-500 hover:text-gray-300 transition-colors">
               <X size={14} />
             </button>
          </div>
          <div className="flex-1 p-4 overflow-y-auto bg-dark-950">
            <pre className="text-[11px] font-mono text-gray-300 whitespace-pre-wrap leading-relaxed">
              {selectedFile.content}
            </pre>
          </div>
        </div>
      )}
    </aside>
  );
};
