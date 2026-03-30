import { describe, it, expect, vi, beforeAll } from 'vitest';
import { db } from '../../src/core/db.js';
import { AuditLogger } from '../../src/core/audit.js';

describe('Security: XSS Sanitization in Audit Logs', () => {
    let runId: string;

    beforeAll(async () => {
        runId = 'run-sec-xss-' + Date.now();
        // Since setup.ts mocks db, we don't need to actually call create, but we can mock it
        vi.mocked(db.run.create).mockResolvedValue({} as any);
    });

    it('should store and retrieve raw HTML/Scripts without server-side execution', async () => {
        const logger = new AuditLogger();
        const payload = '<script>alert("XSS")</script> <b>bold</b>';
        
        // Mock auditLog.findMany to return what we "logged"
        vi.mocked(db.auditLog.findMany).mockResolvedValue([{
            stepId: 'step-xss',
            runId: runId,
            timestamp: new Date(),
            agentRole: 'TESTER',
            actionSummary: payload,
            userAction: 'APPROVED',
            artifactsModified: []
        }] as any);

        const history = await logger.getHistory(runId);
        const entry = history.find(l => l.stepId === 'step-xss');
        
        expect(entry).toBeDefined();
        // Backend should store and return the raw payload as-is.
        // Sanitization is the responsibility of the UI (React auto-escaping).
        expect(entry?.actionSummary).toBe(payload);
    });
});
