import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '@/core/db.js';
import { execSync, spawnSync } from 'child_process';
import fs from 'node:fs';

// Mock modules used by server.ts REST handlers
vi.mock('child_process', () => ({
  execSync: vi.fn(),
  spawnSync: vi.fn()
}));
vi.mock('fs');

// Import the tools functions directly — they're pure functions wrapping execSync
import {
  getGitDiff,
  listWorkspaceFilesAtStep,
  readWorkspaceFileAtStep,
  listWorkspaceFiles
} from '@/core/tools.js';

/**
 * Integration tests for Phase 6 REST API endpoint logic.
 * 
 * These tests validate the data flow from DB lookup → tools.ts → response,
 * matching what server.ts does in the route handlers.
 * We test the logic chain, not HTTP layer (no Express supertest needed).
 */
describe('Phase 6: REST API Data Flow', () => {
  const mockRunId = 'run-test-project-123';
  const mockRun = {
    id: mockRunId,
    projectName: 'test-project',
    originalPrompt: 'Build a calculator',
    workspacePath: '/tmp/workspaces/run-test-project-123',
    status: 'running',
    currentStep: 'developer',
    gitRepo: null,
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/runs/:id/diff (data flow)', () => {
    it('should return diff from getGitDiff when run exists', async () => {
      // Simulate: server looks up run, then calls getGitDiff(run.workspacePath)
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      
      vi.mocked(execSync)
        .mockReturnValueOnce(Buffer.from('abc123\n'))  // git rev-list
        .mockReturnValueOnce(Buffer.from('diff --git a/app.ts b/app.ts\n+hello'));  // git diff

      // Simulate the endpoint logic
      const run = await db.run.findUnique({ where: { id: mockRunId } });
      expect(run).not.toBeNull();
      
      const diff = getGitDiff(run!.workspacePath);
      expect(diff).toContain('diff --git');
    });

    it('should return empty diff when no changes exist', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      
      vi.mocked(execSync)
        .mockReturnValueOnce(Buffer.from('abc123\n'))
        .mockReturnValueOnce(Buffer.from(''));

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      const diff = getGitDiff(run!.workspacePath);
      expect(diff).toBe('');
    });

    it('should handle missing run gracefully', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(null);
      
      const run = await db.run.findUnique({ where: { id: 'nonexistent' } });
      expect(run).toBeNull();
      // Server would return 404 here
    });
  });

  describe('GET /api/runs/:id/history/:stepId/files (data flow)', () => {
    it('should return file list at snapshot step via listWorkspaceFilesAtStep', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from('src/index.ts\nsrc/app.ts\npackage.json\n'),
        stderr: Buffer.from('')
      } as any);

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      const stepId = 'run-test-project-123-developer-done';
      const files = listWorkspaceFilesAtStep(run!.workspacePath, stepId);

      expect(files).toEqual(['src/index.ts', 'src/app.ts', 'package.json']);
      expect(spawnSync).toHaveBeenCalledWith(
        'git',
        ['ls-tree', '-r', '--name-only', stepId],
        { cwd: mockRun.workspacePath }
      );
    });

    it('should throw for invalid stepId', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      vi.mocked(spawnSync).mockReturnValue({
        status: 128,
        stdout: Buffer.from(''),
        stderr: Buffer.from('fatal: not a valid object name')
      } as any);

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      expect(() => listWorkspaceFilesAtStep(run!.workspacePath, 'bad-tag')).toThrow('Git error');
    });
  });

  describe('GET /api/runs/:id/history/:stepId/files/:filepath (data flow)', () => {
    it('should return file content at snapshot via readWorkspaceFileAtStep', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from('export function main() { return 42; }'),
        stderr: Buffer.from('')
      } as any);

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      const stepId = 'run-test-project-123-developer-done';
      const content = readWorkspaceFileAtStep(run!.workspacePath, stepId, 'src/index.ts');

      expect(content).toBe('export function main() { return 42; }');
    });

    it('should throw for missing file at step', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      vi.mocked(spawnSync).mockReturnValue({
        status: 128,
        stdout: Buffer.from(''),
        stderr: Buffer.from('fatal: path not found')
      } as any);

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      expect(() => readWorkspaceFileAtStep(run!.workspacePath, 'step-1', 'nonexistent.ts')).toThrow('Git error');
    });

    it('should handle URL-encoded filepath (e.g. spaces, special chars)', async () => {
      vi.mocked(db.run.findUnique).mockResolvedValue(mockRun as any);
      vi.mocked(spawnSync).mockReturnValue({
        status: 0,
        stdout: Buffer.from('content'),
        stderr: Buffer.from('')
      } as any);

      const run = await db.run.findUnique({ where: { id: mockRunId } });
      // Simulate decodeURIComponent as server.ts does
      const encodedPath = 'src%2Fmy%20file.ts';
      const decodedPath = decodeURIComponent(encodedPath);
      const content = readWorkspaceFileAtStep(run!.workspacePath, 'step-1', decodedPath);

      expect(content).toBe('content');
    });
  });

  describe('WORKSPACE_SYNC (workspace file listing)', () => {
    it('should return file listing via listWorkspaceFiles for initial hydration', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readdirSync).mockReturnValue(['index.ts', 'package.json'] as any);
      vi.mocked(fs.statSync).mockReturnValue({ isDirectory: () => false, size: 50 } as any);
      vi.mocked(fs.readFileSync).mockReturnValue('content');

      const files = listWorkspaceFiles(mockRun.workspacePath);
      expect(files).toHaveLength(2);
      expect(files.every(f => f.content === 'content')).toBe(true);
    });
  });
});
