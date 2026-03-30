import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuditLogger } from '@/core/audit.js';
import { db } from '@/core/db.js';

// db is mocked in setup.ts

describe('AuditLogger', () => {
  let logger: AuditLogger;
  const runId = 'run-123';

  beforeEach(() => {
    vi.clearAllMocks();
    logger = new AuditLogger();
  });

  it('should log an entry', async () => {
    const entry = {
      stepId: 'step-1',
      runId,
      timestamp: Date.now(),
      agentRole: 'PM',
      actionSummary: 'Did something',
      artifactsModified: ['a.js'],
      userAction: 'APPROVED' as const,
    };

    await logger.log(entry);
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        stepId: 'step-1',
        agentRole: 'PM',
        actionSummary: 'Did something',
      }),
    });
  });

  it('should retrieve history for a run', async () => {
    const mockDbLogs = [
      { stepId: '1', runId, timestamp: new Date(), agentRole: 'PM', actionSummary: 'S1', artifactsModified: [] },
      { stepId: '2', runId, timestamp: new Date(), agentRole: 'ARCH', actionSummary: 'S2', artifactsModified: [] },
    ];
    vi.mocked(db.auditLog.findMany).mockResolvedValue(mockDbLogs as any);

    const history = await logger.getHistory(runId);
    expect(history).toHaveLength(2);
    expect(history[0]?.agentRole).toBe('PM');
    expect(history[1]?.agentRole).toBe('ARCH');
  });

  describe('truncateAfter', () => {
    it('should delete logs after a specific step', async () => {
      const stepId = 'step-target';
      const targetTimestamp = new Date('2024-01-01');
      
      vi.mocked(db.auditLog.findFirst).mockResolvedValue({ stepId, timestamp: targetTimestamp } as any);

      await logger.truncateAfter(runId, stepId);

      expect(db.auditLog.deleteMany).toHaveBeenCalledWith({
        where: {
          runId,
          timestamp: { gt: targetTimestamp },
        },
      });
    });

    it('should do nothing if step is not found', async () => {
      vi.mocked(db.auditLog.findFirst).mockResolvedValue(null as any);
      await logger.truncateAfter(runId, 'ghost');
      expect(db.auditLog.deleteMany).not.toHaveBeenCalled();
    });
  });
});
