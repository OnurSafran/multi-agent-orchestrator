import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import { execSync } from 'child_process';
import { createWorkspace, deleteWorkspace, getLatestCommitHash } from '@/core/memory.js';

const { mockExistsSync, mockMkdir, mockRm } = vi.hoisted(() => ({
  mockExistsSync: vi.fn(),
  mockMkdir: vi.fn().mockResolvedValue(undefined),
  mockRm: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: mockExistsSync,
    default: {
      ...actual,
      existsSync: mockExistsSync,
    }
  };
});

vi.mock('node:fs/promises', () => ({
  default: {
    mkdir: mockMkdir,
    rm: mockRm,
  },
  mkdir: mockMkdir,
  rm: mockRm,
}));

vi.mock('child_process', () => ({
  execSync: vi.fn(),
  execFile: vi.fn((file, args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (cb) cb(null, { stdout: '' }, '');
    return {} as any;
  }),
}));

describe('Memory Utility', () => {
  const runId = 'test-run-123';
  const mockCwd = '/Users/onursafran/project';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(process, 'cwd').mockReturnValue(mockCwd);
  });

  describe('createWorkspace', () => {
    it('should initialize a fresh repo when no gitRepo is provided', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      
      const wsPath = await createWorkspace(runId);

      const fsPromises = await import('node:fs/promises');
      expect(fsPromises.default.mkdir).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true });
      
      const { execFile } = await import('child_process');
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['init']), expect.any(Object), expect.any(Function));
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['commit', '--allow-empty']), expect.any(Object), expect.any(Function));
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['checkout', '-b', `agent-feature/${runId}`]), expect.any(Object), expect.any(Function));
      expect(wsPath).toContain(runId);
    });

    it('should clone a repo when gitRepo is provided', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const gitRepo = 'https://github.com/user/repo.git';

      const wsPath = await createWorkspace(runId, gitRepo);

      const { execFile } = await import('child_process');
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['clone', gitRepo, '.']), expect.any(Object), expect.any(Function));
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['config', 'user.email']), expect.any(Object), expect.any(Function));
      expect(vi.mocked(execFile)).toHaveBeenCalledWith(`git`, expect.arrayContaining(['checkout', '-b', `agent-feature/${runId}`]), expect.any(Object), expect.any(Function));
      expect(wsPath).toContain(runId);
    });

    it('should throw and cleanup if clone fails', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('clone')) {
           cb(new Error('Network error'), null, 'Network error');
        } else {
           cb(null, { stdout: '' }, '');
        }
        return {} as any;
      });

      await expect(createWorkspace(runId, 'bad-repo')).rejects.toThrow('Git clone failed: Network error');
      const fsPromises = await import('node:fs/promises');
      expect(fsPromises.default.rm).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true, force: true });
    });
  });

  describe('deleteWorkspace', () => {
    it('should delete existing workspace', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      await deleteWorkspace(runId);
      const fsPromises = await import('node:fs/promises');
      expect(fsPromises.default.rm).toHaveBeenCalledWith(expect.stringContaining(runId), { recursive: true, force: true });
    });

    it('should do nothing if workspace does not exist', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      await deleteWorkspace(runId);
      const fsPromises = await import('node:fs/promises');
      expect(fsPromises.rm).not.toHaveBeenCalled();
    });
  });

  describe('getLatestCommitHash', () => {
    it('should return trimmed hash from git', async () => {
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        cb(null, { stdout: 'abc123hash\n' }, '');
        return {} as any;
      });
      const hash = await getLatestCommitHash('/tmp/ws');
      expect(hash).toBe('abc123hash');
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['rev-parse', 'HEAD']), expect.objectContaining({ cwd: '/tmp/ws' }), expect.any(Function));
    });
  });
});
