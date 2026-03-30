import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as child_process from 'node:child_process';
import { TransactionManager } from '../../src/core/transaction.js';
import { db } from '../../src/core/db.js';
import { createWorkspace, deleteWorkspace } from '../../src/core/memory.js';

// We must mock child_process at the top level for ESM
vi.mock('node:child_process', async () => {
    const actual = await vi.importActual('node:child_process') as any;
    return {
        ...actual,
        execSync: vi.fn(),
        execFile: vi.fn((_file, _args, options, callback) => {
            const cb = typeof options === 'function' ? options : callback;
            if (cb) cb(null, { stdout: '' }, '');
            return {} as any;
        }),
    };
});

describe('Security: Snapshot Integrity and Error Handling', () => {
    let runId: string;
    let workspacePath: string;

    beforeAll(async () => {
        runId = 'run-sec-snap-' + Date.now();
        workspacePath = await createWorkspace(runId);
        
        // Mock DB responses because setup.ts mocks the whole DB
        vi.mocked(db.run.findUnique).mockResolvedValue({ id: runId } as any);
        vi.mocked(db.run.update).mockResolvedValue({} as any);
    });

    afterAll(async () => {
        await deleteWorkspace(runId);
    });

    it('should log a SYSTEM audit error if git tag fails', async () => {
        const tx = new TransactionManager(workspacePath, runId);
        
        // Mock execFile to fail specifically on git tag
        const { execFile } = await import('node:child_process');
        vi.mocked(execFile).mockImplementation((_file, args, options, callback) => {
            const cb = (typeof options === 'function' ? options : callback) as any;
            if (args?.includes('tag')) {
                cb(new Error('Lock file found or other git error'), null, 'Lock file found');
            } else {
                cb(null, { stdout: '' }, '');
            }
            return {} as any;
        });

        // Trigger logAction which calls git snapshot
        const stepId = await tx.logAction('ARCHITECT', 'Testing failure', { foo: 'bar' });

        expect(stepId).toBeDefined();

        // Verify auditLogger.log was called with SYSTEM and CRITICAL message
        // Since AuditLogger is not mocked, it calls db.auditLog.create
        expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                agentRole: 'SYSTEM',
                actionSummary: expect.stringContaining('CRITICAL: Git snapshot failed')
            })
        }));
    });
});
