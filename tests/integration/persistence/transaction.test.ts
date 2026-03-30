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
  execFile: vi.fn((_file, _args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (cb) cb(null, { stdout: '' }, '');
    return {} as any;
  }),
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
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('rev-parse')) {
           cb(null, { stdout: 'hash123' }, '');
        } else {
           cb?.(null, { stdout: '' }, '');
        }
        return {} as any;
      });

      const stepId = await tx.logAction('DEVELOPER', 'Done', { foo: 'bar' }, undefined, ['a.js'], 'dev-done');

      expect(stepId).toContain(runId);
      expect(stepId).toContain('dev-done');
      
      // Verify Git calls
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['add', '.']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['commit', '--allow-empty']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['tag', '-f', stepId]), expect.any(Object), expect.any(Function));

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
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('rev-parse')) {
           cb(null, { stdout: 'oldhash' }, '');
        } else {
           cb?.(null, { stdout: '' }, '');
        }
        return {} as any;
      });

      const restoredContext = await tx.rollbackToStep(stepId);

      expect(restoredContext).toEqual(mockContext);
      
      // Verify Git reset
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['reset', '--hard', stepId]), expect.any(Object), expect.any(Function));
      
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
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('branch') && args?.includes('--list')) {
           cb(null, { stdout: '* main' }, '');
        } else {
           cb?.(null, { stdout: '' }, '');
        }
        return {} as any;
      });
      await tx.commitTransaction();
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['checkout', 'main']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['merge']), expect.any(Object), expect.any(Function));
    });

    it('should detect master branch correctly (BUG-O coverage)', async () => {
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('branch') && args?.includes('--list')) {
           cb(null, { stdout: '* master' }, '');
        } else {
           cb?.(null, { stdout: '' }, '');
        }
        return {} as any;
      });
      await tx.commitTransaction();
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['checkout', 'master']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['merge']), expect.any(Object), expect.any(Function));
    });
  });

  describe('abortTransaction', () => {
    it('should reset and clean workspace', async () => {
      await tx.abortTransaction();
      const { execFile } = await import('child_process');
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['reset', '--hard']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['clean', '-fdx']), expect.any(Object), expect.any(Function));
    });

    it('should delete the feature branch after resetting workspace (BUG-Q coverage)', async () => {
      const { execFile } = await import('child_process');
      vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
        const cb = (typeof options === 'function' ? options : callback) as any;
        if (args?.includes('branch') && args?.includes('--list')) {
           cb(null, { stdout: '* main' }, '');
        } else {
           cb?.(null, { stdout: '' }, '');
        }
        return {} as any;
      });
      await tx.abortTransaction();
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['checkout', 'main']), expect.any(Object), expect.any(Function));
      expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['branch', '-D', 'agent-feature/run-123']), expect.any(Object), expect.any(Function));
    });
  });
});
