import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TransactionManager } from '@/core/transaction.js';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { db } from '@/core/db.js';
import * as memory from '@/core/memory.js';

// Mock dependencies
vi.mock('node:child_process', () => ({
  execSync: vi.fn(),
  execFile: vi.fn((file, args, options, callback) => {
    const cb = (typeof options === 'function' ? options : callback) as any;
    if (cb) cb(null, { stdout: '' }, '');
    return {} as any;
  }),
}));

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(),
  }
}));

vi.mock('@/core/db.js', () => ({
  db: {
    run: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    runSnapshot: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    }
  }
}));

vi.mock('@/core/memory.js', () => ({
  getLatestCommitHash: vi.fn().mockReturnValue('mock-hash'),
}));

vi.mock('@/core/audit.js', () => {
  const mockAL = {
    log: vi.fn().mockResolvedValue({}),
    truncateAfter: vi.fn().mockResolvedValue({}),
  };
  return {
    AuditLogger: vi.fn().mockImplementation(function() {
      return mockAL;
    }),
  };
});

describe('TransactionManager', () => {
  const workspacePath = '/tmp/test';
  const runId = 'run-1';
  let tm: TransactionManager;

  beforeEach(() => {
    vi.clearAllMocks();
    (fs.existsSync as any).mockReturnValue(true);
    tm = new TransactionManager(workspacePath, runId);
  });

  describe('logAction', () => {
    it('should commit changes and return stepId', async () => {
      (db.run.findUnique as any).mockResolvedValue({ id: runId });
      const stepId = await tm.logAction('pm', 'test summary', { id: runId }, 'APPROVED', [], 'step-1');
      
      expect(stepId).toBe('run-1-step-1');
      const { execFile } = await import('node:child_process');
      expect(execFile).toHaveBeenCalledWith(
        'git',
        expect.arrayContaining(['add', '.']),
        expect.objectContaining({ cwd: workspacePath }),
        expect.any(Function)
      );
      expect(execFile).toHaveBeenCalledWith(
        'git',
        expect.arrayContaining(['commit', '--allow-empty']),
        expect.objectContaining({ cwd: workspacePath }),
        expect.any(Function)
      );
      expect(db.runSnapshot.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
              where: { stepId: 'run-1-step-1' }
          })
      );
    });

    it('should handle git failures and still return stepId', async () => {
       (execSync as any).mockImplementation(() => { throw new Error('git error'); });
       (db.run.findUnique as any).mockResolvedValue({ id: runId });

       const stepId = await tm.logAction('pm', 'test summary', { id: runId }, 'APPROVED', [], 'step-1');
       expect(stepId).toBe('run-1-step-1');
    });
  });

  describe('rollbackToStep', () => {
    it('should reset to specific hash and return context', async () => {
        (db.runSnapshot.findUnique as any).mockResolvedValue({
            stepId: 'run-1-step-1',
            context: { id: 'run-1', currentStep: 'pm' }
        });

        const context = await tm.rollbackToStep('run-1-step-1');

        expect(context.id).toBe('run-1');
        expect(context.currentStep).toBe('pm');
        const { execFile } = await import('node:child_process');
        expect(execFile).toHaveBeenCalledWith(
            'git',
            expect.arrayContaining(['reset', '--hard', 'run-1-step-1']),
            expect.objectContaining({ cwd: workspacePath }),
            expect.any(Function)
        );
    });

    it('should throw if snapshot not found', async () => {
        (db.runSnapshot.findUnique as any).mockResolvedValue(null);
        await expect(tm.rollbackToStep('missing')).rejects.toThrow('Snapshot missing not found');
    });
  });
});
