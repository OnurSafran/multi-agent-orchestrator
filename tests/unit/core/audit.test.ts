import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuditLogger } from '@/core/audit.js';
import { db } from '@/core/db.js';

// Mock db
vi.mock('@/core/db.js', () => ({
  db: {
    auditLog: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn()
    }
  }
}));

describe('AuditLogger', () => {
  let logger: AuditLogger;

  beforeEach(() => {
    vi.clearAllMocks();
    logger = new AuditLogger();
  });

  describe('log', () => {
    it('should create an audit log entry in the database', async () => {
      const entry = {
        runId: 'run-1',
        stepId: 'step-1',
        agentRole: 'pm',
        actionSummary: 'summary',
        artifactsModified: ['file1.js'],
        timestamp: Date.now(),
        userAction: 'APPROVED' as const
      };

      await logger.log(entry);

      expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          runId: 'run-1',
          stepId: 'step-1',
          userAction: 'APPROVED'
        })
      }));
    });
  });

  describe('getHistory', () => {
    it('should return all logs if no runId is provided', async () => {
      (db.auditLog.findMany as any).mockResolvedValue([
        { stepId: '1', runId: 'r1', timestamp: new Date(), agentRole: 'pm', actionSummary: 's', artifactsModified: [] }
      ]);

      const logs = await logger.getHistory();
      expect(logs).toHaveLength(1);
      expect(db.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    });

    it('should filter by runId if provided', async () => {
        await logger.getHistory('run-1');
        expect(db.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { runId: 'run-1' } }));
    });
  });

  describe('truncateAfter', () => {
    it('should delete many logs after the specified step', async () => {
        const stepTime = new Date('2024-01-01');
        (db.auditLog.findFirst as any).mockResolvedValue({ id: 1, timestamp: stepTime });

        await logger.truncateAfter('run-1', 'step-1');

        expect(db.auditLog.deleteMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                runId: 'run-1',
                timestamp: { gte: stepTime },
                stepId: { not: 'step-1' }
            }
        }));
    });

    it('should return early if step not found', async () => {
        (db.auditLog.findFirst as any).mockResolvedValue(null);
        await logger.truncateAfter('run-1', 'step-1');
        expect(db.auditLog.deleteMany).not.toHaveBeenCalled();
    });
  });
});
