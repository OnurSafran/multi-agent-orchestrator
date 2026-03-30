import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import { execSync } from 'child_process';
import { createWorkspace, deleteWorkspace, getLatestCommitHash } from '@/core/memory.js';

vi.mock('fs');
vi.mock('child_process', () => ({
  execSync: vi.fn()
}));

describe('Memory Utility', () => {
  const runId = 'test-run-123';
  const mockCwd = '/Users/onursafran/project';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(process, 'cwd').mockReturnValue(mockCwd);
  });

  describe('createWorkspace', () => {
    it('should initialize a fresh repo when no gitRepo is provided', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      
      const wsPath = createWorkspace(runId);

      expect(fs.mkdirSync).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true });
      expect(vi.mocked(execSync)).toHaveBeenCalledWith(`git init`, expect.any(Object));
      expect(vi.mocked(execSync)).toHaveBeenCalledWith(expect.stringContaining('git commit --allow-empty'), expect.any(Object));
      expect(vi.mocked(execSync)).toHaveBeenCalledWith(expect.stringContaining(`git checkout -b agent-feature/${runId}`), expect.any(Object));
      expect(wsPath).toContain(runId);
    });

    it('should clone a repo when gitRepo is provided', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const gitRepo = 'https://github.com/user/repo.git';

      const wsPath = createWorkspace(runId, gitRepo);

      expect(vi.mocked(execSync)).toHaveBeenCalledWith(`git clone ${gitRepo} .`, expect.any(Object));
      expect(vi.mocked(execSync)).toHaveBeenCalledWith(expect.stringContaining('git config user.email'), expect.any(Object));
      expect(vi.mocked(execSync)).toHaveBeenCalledWith(expect.stringContaining(`git checkout -b agent-feature/${runId}`), expect.any(Object));
      expect(wsPath).toContain(runId);
    });

    it('should throw and cleanup if clone fails', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      vi.mocked(execSync).mockImplementation((cmd: string) => {
        if (cmd.startsWith('git clone')) throw new Error('Network error');
        return '' as any;
      });

      expect(() => createWorkspace(runId, 'bad-repo')).toThrow('Git clone failed: Network error');
      expect(fs.rmSync).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true, force: true });
    });
  });

  describe('deleteWorkspace', () => {
    it('should delete existing workspace', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      deleteWorkspace(runId);
      expect(fs.rmSync).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true, force: true });
    });

    it('should do nothing if workspace does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      deleteWorkspace(runId);
      expect(fs.rmSync).not.toHaveBeenCalled();
    });
  });

  describe('getLatestCommitHash', () => {
    it('should return trimmed hash from git', () => {
      vi.mocked(execSync).mockReturnValue(Buffer.from('abc123hash\n'));
      const hash = getLatestCommitHash('/tmp/ws');
      expect(hash).toBe('abc123hash');
      expect(execSync).toHaveBeenCalledWith('git rev-parse HEAD', { cwd: '/tmp/ws' });
    });
  });
});
