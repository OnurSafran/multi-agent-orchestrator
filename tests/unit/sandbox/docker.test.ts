import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DockerSandboxManager } from '@/sandbox/docker.js';
import { spawn, execFileSync } from 'node:child_process';
import EventEmitter from 'node:events';

// Mock node:child_process
vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
  execFileSync: vi.fn(),
}));

describe('DockerSandboxManager', () => {
  let manager: DockerSandboxManager;

  beforeEach(() => {
    vi.clearAllMocks();
    manager = DockerSandboxManager.getInstance();
    (manager as any).activeContainers.clear();
  });

  describe('executeInSandbox', () => {
    it('should execute command and return pass result', async () => {
      const mockChild = new EventEmitter() as any;
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.kill = vi.fn();

      (spawn as any).mockReturnValue(mockChild);

      const promise = manager.executeInSandbox('run-1', 'ls', '/tmp/ws');

      mockChild.stdout.emit('data', Buffer.from('file1\n'));
      mockChild.emit('close', 0);

      const result = await promise;

      expect(result.status).toBe('pass');
      expect(result.stdout).toContain('file1');
    });

    it('should return fail result on non-zero exit code', async () => {
      const mockChild = new EventEmitter() as any;
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.kill = vi.fn();

      (spawn as any).mockReturnValue(mockChild);

      const promise = manager.executeInSandbox('run-1', 'false', '/tmp/ws');

      mockChild.stderr.emit('data', Buffer.from('error occurred'));
      mockChild.emit('close', 1);

      const result = await promise;

      expect(result.status).toBe('fail');
      expect(result.exit_code).toBe(1);
    });

    it('should handle timeout correctly by returning failure result', async () => {
        vi.useFakeTimers();
        const mockChild = new EventEmitter() as any;
        mockChild.stdout = new EventEmitter();
        mockChild.stderr = new EventEmitter();
        mockChild.kill = vi.fn();
  
        (spawn as any).mockReturnValue(mockChild);
  
        const promise = manager.executeInSandbox('run-1', 'sleep 1000', '/tmp/ws', { timeoutSeconds: 5 });
  
        // Trigger timeout
        vi.advanceTimersByTime(20000); 
  
        const result = await promise;
        expect(result.status).toBe('fail');
        expect(result.stderr).toContain('Execution Timeout');
        expect(mockChild.kill).toHaveBeenCalledWith('SIGKILL');
        vi.useRealTimers();
    });
  });

  describe('killContainersForRun', () => {
    it('should kill tracked containers', async () => {
      (manager as any).activeContainers.set('run-1', new Set(['container-1']));
      await manager.killContainersForRun('run-1');
      expect(execFileSync).toHaveBeenCalledWith('docker', ['kill', 'container-1'], expect.any(Object));
    });
  });

  describe('cleanupAllOrphanedContainers', () => {
    it('should kill and remove orphaned containers', () => {
      (execFileSync as any).mockImplementation((cmd: string, args: string[]) => {
          if (args[0] === 'info') return Buffer.from('ok');
          if (args[0] === 'ps') return Buffer.from('orchestrator-run-1-abc\n');
          return Buffer.from('');
      });

      DockerSandboxManager.cleanupAllOrphanedContainers();

      expect(execFileSync).toHaveBeenCalledWith('docker', ['kill', 'orchestrator-run-1-abc'], expect.any(Object));
    });
  });
});
