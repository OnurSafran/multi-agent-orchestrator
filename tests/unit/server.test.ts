import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    mockApp: { use: vi.fn().mockReturnThis(), get: vi.fn().mockReturnThis(), post: vi.fn().mockReturnThis(), listen: vi.fn().mockReturnThis() },
    mockHttpServer: { listen: vi.fn() },
    mockSocket: { id: 'socket-1', join: vi.fn(), leave: vi.fn(), emit: vi.fn(), on: vi.fn() },
    mockIo: { on: vi.fn(), to: vi.fn().mockReturnValue({ emit: vi.fn() }) }
}));

vi.mock('express', () => {
    const express: any = () => mocks.mockApp;
    express.json = vi.fn().mockReturnValue((req: any, res: any, next: any) => next());
    express.static = vi.fn().mockReturnValue((req: any, res: any, next: any) => next());
    return { default: express };
});

vi.mock('node:http', () => ({ createServer: vi.fn().mockReturnValue(mocks.mockHttpServer) }));

vi.mock('socket.io', () => {
    class MockServer { 
        on = (e: string, h: any) => { 
            if (e === 'connection') h(mocks.mockSocket); 
            mocks.mockIo.on(e, h); 
        };
        to = mocks.mockIo.to;
    }
    return { Server: MockServer };
});

vi.mock('@/core/db.js', () => ({
    db: {
        run: {
            findMany: vi.fn().mockResolvedValue([{ id: 'run-1' }]),
            findUnique: vi.fn().mockResolvedValue({ id: 'run-1', workspacePath: '/tmp' }),
            create: vi.fn().mockResolvedValue({ id: 'run-new' }),
            update: vi.fn().mockResolvedValue({}),
            delete: vi.fn().mockResolvedValue({}),
        }
    }
}));

vi.mock('@/core/memory.js', () => ({
    createWorkspace: vi.fn().mockReturnValue('/tmp/ws'),
    deleteWorkspace: vi.fn(),
    cleanupOrphanedWorkspaces: vi.fn().mockResolvedValue({}),
}));

describe('Server Final Coverage Robust Fix', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should cover startup and all socket events', async () => {
        vi.resetModules();
        await import('@/server.js');
        
        const h = (e: string) => {
            const call = mocks.mockSocket.on.mock.calls.find(c => c[0] === e);
            if (!call) throw new Error(`Socket handler ${e} not found`);
            return call[1];
        };
        
        const getHandler = (pattern: string) => {
            const call = mocks.mockApp.get.mock.calls.find(c => c[0] === pattern);
            if (!call) throw new Error(`GET route ${pattern} not found`);
            return call[1];
        };

        const res = { json: vi.fn(), set: vi.fn(), sendFile: vi.fn(), status: vi.fn().mockReturnThis() };
        await getHandler('/api/runs')({}, res);
        await getHandler('/api/runs/:runId/diff')({ params: { runId: 'run-1' } }, res);
        
        // Sockets
        await h('START_RUN')({ prompt: 'p', projectName: 'proj' });
        await h('CANCEL_RUN')({ runId: 'run-1' });
        await h('USER_APPROVED')({ runId: 'run-1' });
        await h('ROLLBACK_TO_STEP')({ runId: 'run-1', stepId: 'step-1' });
        await h('RETRY_RUN')({ runId: 'run-1' });
        await h('DELETE_RUN')({ runId: 'run-1' });
        await h('GET_AUDIT_LOGS')({ runId: 'run-1' });
        await h('JOIN_DASHBOARD')();

        expect(mocks.mockHttpServer.listen).toHaveBeenCalled();
    });
});
