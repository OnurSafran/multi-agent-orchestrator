import React, { useEffect, useRef } from 'react';
import { Socket } from 'socket.io-client';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Eraser } from 'lucide-react';

interface SandboxTerminalProps {
  socket: Socket | null;
}

export const SandboxTerminal: React.FC<SandboxTerminalProps> = ({ socket }) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);

  useEffect(() => {
    if (!terminalRef.current) return;

    const term = new XTerm({
      theme: {
        background: '#0A0A0F',
        foreground: '#d4d4d4',
        cursor: '#6366F1',
        selectionBackground: '#264F78',
        black: '#1E1E28',
        brightBlack: '#4A4A5A',
      },
      fontFamily: "'JetBrains Mono', Menlo, Monaco, 'Courier New', monospace",
      fontSize: 11,
      lineHeight: 1.4,
      disableStdin: true,
      cursorBlink: true,
      cursorStyle: 'bar',
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(terminalRef.current);
    fitAddon.fit();

    xtermRef.current = term;

    term.writeln('\x1b[38;2;99;102;241m❯\x1b[0m \x1b[2mAwaiting sandbox execution...\x1b[0m');

    const handleResize = () => fitAddon.fit();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      term.dispose();
    };
  }, []);

  useEffect(() => {
    if (!socket || !xtermRef.current) return;

    const handleTerminalOutput = (event: any) => {
      const outputText = typeof event === 'string' ? event : (event.data || event.stdout || '');
      // Replace only \n with \r\n for xterm.js compatibility, 
      // but do NOT append an additional \r\n at the end of every chunk.
      const formatted = outputText.replace(/\n/g, '\r\n');
      xtermRef.current?.write(formatted);
    };

    socket.on('TERMINAL_STREAM', handleTerminalOutput);
    socket.on('TERMINAL_OUTPUT', handleTerminalOutput);
    
    const handleDisconnect = () => {
      xtermRef.current?.writeln('\r\n\x1b[31m⚠ Disconnected from Orchestrator\x1b[0m');
    };
    socket.on('disconnect', handleDisconnect);

    return () => {
      socket.off('TERMINAL_STREAM', handleTerminalOutput);
      socket.off('TERMINAL_OUTPUT', handleTerminalOutput);
      socket.off('disconnect', handleDisconnect);
    };
  }, [socket]);

  const clearTerminal = () => {
    xtermRef.current?.clear();
    xtermRef.current?.writeln('\x1b[38;2;99;102;241m❯\x1b[0m \x1b[2mTerminal cleared\x1b[0m');
  };

  return (
    <aside className="w-96 shrink-0 flex flex-col bg-dark-950 relative z-0 border-l border-dark-700/50">
      <div className="px-4 py-2.5 border-b border-dark-700/50 glass flex justify-between items-center">
        <span className="text-[10px] font-bold text-dark-400 uppercase tracking-widest">Execution Sandbox</span>
        <div className="flex items-center gap-2">
          <button 
            onClick={clearTerminal}
            className="p-1 hover:bg-dark-700 rounded transition-colors text-dark-500 hover:text-dark-400"
            title="Clear Terminal"
          >
            <Eraser size={12} />
          </button>
          <span className="px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[9px] font-bold tracking-wider border border-cyan-500/20">DOCKER</span>
        </div>
      </div>
      <div className="flex-1 p-1.5 overflow-hidden bg-dark-950">
        <div ref={terminalRef} className="h-full w-full" />
      </div>
    </aside>
  );
};
