import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TransactionManager } from '@/core/transaction.js';
import { db } from '@/core/db.js';
import { execSync } from 'child_process';
import * as fs from 'node:fs';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const mockFs = {
    ...actual,
    existsSync: vi.fn(() => true),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    readFileSync: vi.fn(() => ''),
    statSync: vi.fn(() => ({ isDirectory: () => false, size: 0, mtimeMs: Date.now() })),
    rmSync: vi.fn(),
  };
  return {
    ...mockFs,
    default: mockFs
  };
});

vi.mock('child_process', () => ({
  execSync: vi.fn(),
  execFile: vi.fn(),
}));

// db is already mocked in setup.ts

describe('TransactionManager', () => {
  const runId = 'run-123';
  const workspacePath = '/tmp/ws';
  let tx: TransactionManager;

  beforeEach(() => {
    vi.clearAllMocks();
    tx = new TransactionManager(workspacePath, runId);
  });

  describe('logAction', () => {
    it('should commit to git and create a DB snapshot', async () => {
      // Mock DB lookups
      vi.mocked(db.run.findUnique).mockResolvedValue({ id: runId, currentStep: 'pm' } as any);
      vi.mocked(db.runSnapshot.upsert).mockResolvedValue({} as any);
      vi.mocked(execSync).mockReturnValue(Buffer.from('hash123')); // for getLatestCommitHash

      const stepId = await tx.logAction('DEVELOPER', 'Done', { foo: 'bar' }, undefined, ['a.js'], 'dev-done');

      expect(stepId).toContain(runId);
      expect(stepId).toContain('dev-done');
      
      // Verify Git calls
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining('git add . && git commit'), expect.any(Object));
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining(`git tag -f ${stepId}`), expect.any(Object));

      // Verify DB calls
      expect(db.run.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: runId },
        data: { latestCommitHash: 'hash123' }
      }));
      expect(db.runSnapshot.upsert).toHaveBeenCalled();
    });
  });

  describe('rollbackToStep', () => {
    it('should reset git and restore context from snapshot', async () => {
      const stepId = 'run-123-step-1';
      const mockContext = { prompt: 'hi', currentStep: 'pm' };
      
      vi.mocked(db.runSnapshot.findUnique).mockResolvedValue({ stepId, context: mockContext } as any);
      vi.mocked(execSync).mockReturnValue(Buffer.from('oldhash'));

      const restoredContext = await tx.rollbackToStep(stepId);

      expect(restoredContext).toEqual(mockContext);
      
      // Verify Git reset
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining(`git reset --hard ${stepId}`), expect.any(Object));
      
      // Verify DB update
      expect(db.run.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: runId },
        data: expect.objectContaining({
          currentStep: 'pm',
          latestCommitHash: 'oldhash'
        })
      }));
    });
  });

  describe('commitTransaction', () => {
    it('should merge feature branch into main', async () => {
      vi.mocked(execSync).mockImplementation((cmd: string) => {
        if (cmd.includes('branch --list')) return Buffer.from('* main');
        return Buffer.from('');
      });
      await tx.commitTransaction();
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining('git checkout main && git merge'), expect.any(Object));
    });

    it('should detect master branch correctly (BUG-O coverage)', async () => {
      vi.mocked(execSync).mockImplementation((cmd: string) => {
        if (cmd.includes('branch --list')) return Buffer.from('* master');
        return Buffer.from('');
      });
      await tx.commitTransaction();
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining('git checkout master && git merge'), expect.any(Object));
    });
  });

  describe('abortTransaction', () => {
    it('should reset and clean workspace', async () => {
      await tx.abortTransaction();
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining('git reset --hard && git clean -fd'), expect.any(Object));
    });

    it('should delete the feature branch after resetting workspace (BUG-Q coverage)', async () => {
      vi.mocked(execSync).mockImplementation((cmd: string) => {
        if (cmd.includes('branch --list')) return Buffer.from('* main');
        return Buffer.from('');
      });
      await tx.abortTransaction();
      expect(execSync).toHaveBeenCalledWith(expect.stringContaining('git checkout main && git branch -D agent-feature/run-123'), expect.any(Object));
    });
  });
});
