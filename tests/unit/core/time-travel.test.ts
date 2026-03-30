import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execSync, spawnSync } from 'child_process';
import { 
  listWorkspaceFilesAtStep,
  readWorkspaceFileAtStep,
  getGitDiff,
  getDiffFromHashes
} from '@/core/tools.js';

vi.mock('fs');
vi.mock('child_process', () => ({
  execSync: vi.fn(),
  spawnSync: vi.fn()
}));

describe('Time Travel & Diff Tools', () => {
  const mockWorkspace = '/tmp/test-ws';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listWorkspaceFilesAtStep', () => {
    it('should return file list from git ls-tree at a given stepId', () => {
      vi.mocked(spawnSync).mockReturnValue({ 
        status: 0, 
        stdout: Buffer.from('src/index.ts\nsrc/utils.ts\npackage.json\n'),
        stderr: Buffer.from('')
      } as any);
  
      const files = listWorkspaceFilesAtStep(mockWorkspace, 'run-test-developer-done');
  
      expect(spawnSync).toHaveBeenCalledWith(
        'git', 
        ['ls-tree', '-r', '--name-only', 'run-test-developer-done'],
        { cwd: mockWorkspace }
      );
      expect(files).toEqual(['src/index.ts', 'src/utils.ts', 'package.json']);
    });

    it('should filter out .git files and binary extensions', () => {
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from('.git/config\nsrc/index.ts\nassets/logo.png\nassets/font.woff2\nREADME.md\n'),
        stderr: Buffer.from('')
      } as any);

      const files = listWorkspaceFilesAtStep(mockWorkspace, 'step-1');

      expect(files).toEqual(['src/index.ts', 'README.md']);
    });

    it('should return empty array on git error', () => {
      vi.mocked(spawnSync).mockReturnValue({
        status: 128,
        stdout: Buffer.from(''),
        stderr: Buffer.from('fatal: not a git repo')
      } as any);

      expect(() => listWorkspaceFilesAtStep(mockWorkspace, 'nonexistent-tag')).toThrow('Git error');
    });

    it('should return empty array for empty output', () => {
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from(''),
        stderr: Buffer.from('')
      } as any);

      const files = listWorkspaceFilesAtStep(mockWorkspace, 'empty-step');
      expect(files).toEqual([]);
    });
  });

  describe('readWorkspaceFileAtStep', () => {
    it('should return file content via git show at a given stepId', () => {
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from('console.log("hello");'),
        stderr: Buffer.from('')
      } as any);

      const content = readWorkspaceFileAtStep(mockWorkspace, 'run-test-step', 'src/index.ts');

      expect(spawnSync).toHaveBeenCalledWith(
        'git',
        ['show', 'run-test-step:src/index.ts'],
        { cwd: mockWorkspace, maxBuffer: 1024 * 1024 * 5 }
      );
      expect(content).toBe('console.log("hello");');
    });

    it('should sanitize directory traversal in filepath', () => {
      expect(() => readWorkspaceFileAtStep(mockWorkspace, 'step-1', '../../etc/passwd')).toThrow('Invalid filepath');
    });

    it('should throw on git error', () => {
      vi.mocked(spawnSync).mockReturnValue({
        status: 128,
        stdout: Buffer.from(''),
        stderr: Buffer.from('fatal')
      } as any);

      expect(() => readWorkspaceFileAtStep(mockWorkspace, 'step-1', 'missing.ts')).toThrow('Git error');
    });
  });

  describe('getGitDiff', () => {
    it('should return diff from first commit to HEAD', () => {
      // First call: git rev-list --max-parents=0 HEAD
      // Second call: git diff <hash>..HEAD
      vi.mocked(execSync)
        .mockReturnValueOnce(Buffer.from('abc123\n'))
        .mockReturnValueOnce(Buffer.from('diff --git a/index.ts b/index.ts\n+hello'));

      const diff = getGitDiff(mockWorkspace);

      expect(execSync).toHaveBeenCalledTimes(2);
      expect(diff).toContain('diff --git');
    });

    it('should return empty string on error', () => {
      vi.mocked(execSync).mockImplementation(() => { throw new Error('no commits'); });

      const diff = getGitDiff(mockWorkspace);
      expect(diff).toBe('');
    });
  });

  describe('getDiffFromHashes', () => {
    it('should return diff between two commit hashes', () => {
      vi.mocked(execSync).mockReturnValue(Buffer.from('diff --git a/app.ts b/app.ts\n@@ -1 +1 @@\n-old\n+new'));

      const diff = getDiffFromHashes(mockWorkspace, 'abc', 'def');

      expect(execSync).toHaveBeenCalledWith(
        'git diff abc..def',
        { cwd: mockWorkspace, maxBuffer: 1024 * 1024 }
      );
      expect(diff).toContain('-old');
      expect(diff).toContain('+new');
    });

    it('should return empty string on error', () => {
      vi.mocked(execSync).mockImplementation(() => { throw new Error('bad ref'); });

      const diff = getDiffFromHashes(mockWorkspace, 'bad', 'ref');
      expect(diff).toBe('');
    });
  });
});
