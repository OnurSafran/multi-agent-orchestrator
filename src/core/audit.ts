import fs from 'node:fs';
import { db } from './db.js';

export interface AuditLogEntry {
  stepId: string;
  runId: string;
  timestamp: number;
  agentRole: string;
  actionSummary: string;
  userAction?: 'APPROVED' | 'REJECTED' | 'REVISED' | undefined;
  artifactsModified: string[];
}

export class AuditLogger {
  constructor() {}

  public async log(entry: AuditLogEntry): Promise<void> {
     await db.auditLog.create({
       data: {
          runId: entry.runId,
          stepId: entry.stepId,
          agentRole: entry.agentRole,
          actionSummary: entry.actionSummary,
          userAction: entry.userAction ?? null,
          artifactsModified: entry.artifactsModified,
          timestamp: new Date(entry.timestamp)
       }
     });
  }

  public async getHistory(runId?: string): Promise<AuditLogEntry[]> {
    const logs = await db.auditLog.findMany({
       where: runId ? { runId } : {},
       orderBy: { timestamp: 'asc' }
    });
    return logs.map((l: any) => ({
       stepId: l.stepId,
       runId: l.runId,
       timestamp: l.timestamp.getTime(),
       agentRole: l.agentRole,
       actionSummary: l.actionSummary,
       userAction: l.userAction as any,
       artifactsModified: l.artifactsModified as string[]
    }));
  }

  /**
   * Removes all entries for a specific runId that occurred AFTER a given stepId.
   */
  public async truncateAfter(runId: string, stepId: string): Promise<void> {
     const stepInfo = await db.auditLog.findFirst({ where: { runId, stepId } });
     if (!stepInfo) return;
     
     // BUG FIX: Upgraded filtering to 'gte' coupled with a negative stepId filter 
     // ensuring records sharing the exact same millisecond timestamp are still correctly deleted 
     // while preserving the targeted rollback snapshot.
     await db.auditLog.deleteMany({
       where: { 
          runId, 
          timestamp: { gte: stepInfo.timestamp },
          stepId: { not: stepId }
       }
     });
  }
}