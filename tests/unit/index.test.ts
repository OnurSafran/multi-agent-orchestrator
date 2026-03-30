import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    mockRl: {
        on: vi.fn(),
        question: vi.fn((q, cb) => cb('y')),
        close: vi.fn(),
    },
    cliHitlHandler: null as any
}));

describe('Index CLI Deep Coverage Fixed', () => {
    beforeEach(async () => {
        vi.resetModules();
        vi.clearAllMocks();
        
        vi.mock('readline', () => ({
            default: { createInterface: vi.fn().mockReturnValue(mocks.mockRl) }
        }));

        vi.mock('@/core/db.js', () => ({
            db: { run: { create: vi.fn().mockResolvedValue({ id: 'run-1' }) } }
        }));

        vi.mock('@/core/memory.js', () => ({
            createWorkspace: vi.fn().mockReturnValue('/tmp/ws'),
        }));

        vi.mock('@/core/controller.js', () => {
            class MockController {
                constructor(a: any, s: any, r: any, h: any) { mocks.cliHitlHandler = h; }
                start = vi.fn();
                send = vi.fn();
            }
            return { WorkflowController: MockController };
        });

        vi.mock('xstate', async (importOriginal) => {
            const actual: any = await importOriginal();
            return { ...actual, createActor: vi.fn().mockReturnValue({ subscribe: vi.fn().mockReturnValue({ unsubscribe: vi.fn() }), start: vi.fn() }) };
        });

        // Ensure argv has enough length
        process.argv = ['node', 'index.js', 'prompt'];
    });

    it('should NOT throw and cover start logic', async () => {
        await import('@/index.js');
        expect(true).toBe(true);
    });

    it('should handle all HITL branches exhaustively', async () => {
        await import('@/index.js');
        const h = mocks.cliHitlHandler;
        
        // PM Approval (Reject)
        mocks.mockRl.question.mockImplementationOnce((q, cb) => cb('reject'));
        expect(await h('PM_APPROVAL', { stories: [{ title: 'S1', description: 'D1' }] })).toEqual({ type: 'REJECTED' });

        // Architect (Revise)
        mocks.mockRl.question.mockImplementationOnce((q, cb) => cb('n'));
        mocks.mockRl.question.mockImplementationOnce((q, cb) => cb('revision feedback'));
        expect(await h('ARCHITECT_APPROVAL', { techStack: ['node'], instructions: [{ file: 'a.js' }] })).toEqual({ type: 'REVISED', tweak: 'revision feedback' });

        // Migration (Resolution selection)
        mocks.mockRl.question.mockImplementationOnce((q, cb) => cb('1'));
        expect(await h('MIGRATION_APPROVAL', { conflict_resolutions: ['fix it'] })).toEqual({ type: 'APPROVED', resolutionIndex: 0 });

        // User Intervention
        mocks.mockRl.question.mockImplementationOnce((q, cb) => cb('do this specifically'));
        expect(await h('USER_INTERVENTION', {})).toEqual('do this specifically');
    });
});
