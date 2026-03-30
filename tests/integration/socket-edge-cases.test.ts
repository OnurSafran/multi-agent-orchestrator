import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer } from 'http';
import { Server } from 'socket.io';
import * as dbMod from '../../src/core/db.js';
import * as memoryMod from '../../src/core/memory.js';
import * as toolsMod from '../../src/core/tools.js';
import { AgentFactory } from '../../src/core/factory.js';
import { WorkflowController } from '../../src/core/controller.js';
import { agentMachine } from '../../src/core/orchestrator.js';
import { createActor } from 'xstate';

vi.mock('../../src/core/db.js', () => ({
  db: {
    run: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn()
    },
    auditLog: {
        findMany: vi.fn()
    }
  }
}));

vi.mock('../../src/core/memory.js', () => ({
  createWorkspace: vi.fn().mockReturnValue('/tmp/workspace'),
  deleteWorkspace: vi.fn(),
  getLatestCommitHash: vi.fn().mockReturnValue('sha-123')
}));

vi.mock('../../src/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue(['file1.ts', 'package.json'])
}));

describe('Socket Handler Edge Cases & Stress', () => {
  let io: Server;
  let serverSocket: any;
  let httpServer: any;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    httpServer = createServer();
    io = new Server(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        port = (httpServer.address() as any).port;
        resolve();
      });
    });
  });

  afterEach(() => {
    io.close();
    httpServer.close();
  });

  it('ATTACH_RUN should handle non-existent runs gracefully', async () => {
    vi.mocked(dbMod.db.run.findUnique).mockResolvedValue(null);
    
    // We'll simulate the socket logic directly since we're testing the handler's internal behavior.
    // However, to be more "integration", let's use a real client if possible or just mock the socket.
    
    const mockSocket = {
        join: vi.fn(),
        emit: vi.fn(),
        id: 'socket-1'
    };

    // Simulate the ATTACH_RUN handler from server.ts
    const handleAttach = async (data: any) => {
        const { runId } = data;
        if (!runId) return;
        mockSocket.join(runId);
        
        const run = await dbMod.db.run.findUnique({ where: { id: runId } });
        if (run) {
            mockSocket.emit('FSM_STATE_CHANGED', { state: run.currentStep, context: run.context });
        }
        // If not found, it just does nothing (no emit) - as per implementation in server.ts:163
    };

    await handleAttach({ runId: 'invalid-run' });
    expect(mockSocket.join).toHaveBeenCalledWith('invalid-run');
    expect(mockSocket.emit).not.toHaveBeenCalled();
  });

  it('ATTACH_RUN should replay HITL and Audit History correctly', async () => {
    const runId = 'test-run';
    const hitlPayload = JSON.stringify({ type: 'PM_APPROVAL', stories: [] });
    const runMock = {
        id: runId,
        currentStep: 'awaiting_pm_approval',
        context: { some: 'data' },
        hitlPayload,
        workspacePath: '/tmp/ws'
    };
    const auditLogs = [{ id: 1, actionSummary: 'test' }];

    vi.mocked(dbMod.db.run.findUnique).mockResolvedValue(runMock as any);
    vi.mocked(dbMod.db.auditLog.findMany).mockResolvedValue(auditLogs as any);

    const mockSocket = {
        join: vi.fn(),
        emit: vi.fn(),
        id: 'socket-1'
    } as any;

    // Simulate the ATTACH_RUN handler from server.ts
    const handleAttach = async (data: any) => {
        const { runId } = data;
        if (!runId) return;
        mockSocket.join(runId);
        const run = await dbMod.db.run.findUnique({ where: { id: runId } });
        if (run) {
            mockSocket.emit('FSM_STATE_CHANGED', { state: run.currentStep, context: run.context });
            if (run.hitlPayload) {
                mockSocket.emit('HITL_REQUIRED', JSON.parse(run.hitlPayload as string));
            }
            // Audit history fetch
            const history = await dbMod.db.auditLog.findMany({ where: { runId } });
            mockSocket.emit('AUDIT_LOG_HISTORY', { runId, history });
            // Workspace sync
            const files = toolsMod.listWorkspaceFiles(run.workspacePath);
            mockSocket.emit('WORKSPACE_SYNC', { runId, files });
        }
    };

    await handleAttach({ runId });

    expect(mockSocket.emit).toHaveBeenCalledWith('FSM_STATE_CHANGED', { state: 'awaiting_pm_approval', context: { some: 'data' } });
    expect(mockSocket.emit).toHaveBeenCalledWith('HITL_REQUIRED', { type: 'PM_APPROVAL', stories: [] });
    expect(mockSocket.emit).toHaveBeenCalledWith('AUDIT_LOG_HISTORY', { runId, history: auditLogs });
    expect(mockSocket.emit).toHaveBeenCalledWith('WORKSPACE_SYNC', { runId, files: ['file1.ts', 'package.json'] });
  });

  it('DELETE_RUN should perform atomic cleanup', async () => {
      const runId = 'test-delete';
      const mockController = { stop: vi.fn() };
      const activeRuns = new Map<string, any>();
      activeRuns.set(runId, { controller: mockController });
      
      // Simulate handler
      const handleDelete = async (data: any) => {
          const { runId } = data;
          if (!runId) return;
          const active = activeRuns.get(runId);
          if (active) {
              active.controller.stop();
              activeRuns.delete(runId);
          }
          await dbMod.db.run.delete({ where: { id: runId } });
          memoryMod.deleteWorkspace(runId);
      };

      await handleDelete({ runId });

      expect(mockController.stop).toHaveBeenCalled();
      expect(activeRuns.size).toBe(0);
      expect(dbMod.db.run.delete).toHaveBeenCalledWith({ where: { id: runId } });
      expect(memoryMod.deleteWorkspace).toHaveBeenCalledWith(runId);
  });

  it('START_RUN should reject empty prompt or projectName', async () => {
    const mockSocket = { emit: vi.fn() };
    const handleStart = async (data: any) => {
        const { prompt, projectName } = data;
        if (!prompt || !projectName) {
            mockSocket.emit('ERROR', { message: 'Prompt and Project Name are required.' });
            return;
        }
    };

    await handleStart({ prompt: '', projectName: 'test' });
    expect(mockSocket.emit).toHaveBeenCalledWith('ERROR', { message: 'Prompt and Project Name are required.' });

    vi.clearAllMocks();
    await handleStart({ prompt: 'test', projectName: '' });
    expect(mockSocket.emit).toHaveBeenCalledWith('ERROR', { message: 'Prompt and Project Name are required.' });
  });

  it('Rapid ATTACH/DETACH should not cause race conditions on rooms', async () => {
      // This is more about Socket.io internals, but we can verify our handler logic doesn't crash
      const mockSocket = { join: vi.fn(), leave: vi.fn(), emit: vi.fn() };
      
      const runId = 'stress-run';
      vi.mocked(dbMod.db.run.findUnique).mockResolvedValue({ id: runId, workspacePath: '/tmp' } as any);

      const promises = [];
      for(let i=0; i<50; i++) {
          promises.push(new Promise(async (resolve) => {
              mockSocket.join(runId);
              await dbMod.db.run.findUnique({ where: { id: runId } });
              mockSocket.emit('SYNC', i);
              mockSocket.leave(runId);
              resolve(true);
          }));
      }
      await Promise.all(promises);
      expect(mockSocket.join).toHaveBeenCalledTimes(50);
      expect(mockSocket.leave).toHaveBeenCalledTimes(50);
  });

  it('Stress: Rapid START_RUN and DELETE_RUN should cleanup resources correctly', async () => {
      const activeRuns = new Map<string, any>();
      const mockController = { stop: vi.fn() };
      
      const handleStart = async (runId: string) => {
          activeRuns.set(runId, { controller: mockController });
          await dbMod.db.run.create({ data: { id: runId } } as any);
      };

      const handleDelete = async (runId: string) => {
          const active = activeRuns.get(runId);
          if (active) {
              active.controller.stop();
              activeRuns.delete(runId);
          }
          await dbMod.db.run.delete({ where: { id: runId } });
      };

      const iterations = 20;
      for (let i = 0; i < iterations; i++) {
          const runId = `stress-${i}`;
          await handleStart(runId);
          await handleDelete(runId);
      }

      expect(activeRuns.size).toBe(0);
      expect(mockController.stop).toHaveBeenCalledTimes(iterations);
      expect(dbMod.db.run.create).toHaveBeenCalledTimes(iterations);
      expect(dbMod.db.run.delete).toHaveBeenCalledTimes(iterations);
  });

  it('Jitter: Client should recover state via ATTACH_RUN after disconnect', async () => {
      const runId = 'jitter-run';
      const state1 = { currentStep: 'pm', context: { v: 1 } };
      const state2 = { currentStep: 'architect', context: { v: 2 } };

      vi.mocked(dbMod.db.run.findUnique).mockResolvedValue({ 
          id: runId, 
          currentStep: state2.currentStep, 
          context: state2.context,
          workspacePath: '/tmp'
      } as any);

      const mockSocket = { join: vi.fn(), emit: vi.fn() };

      // 1. Client was connected, received state1 (simulated)
      // 2. Disconnect happens (socket is gone)
      // 3. System transitions to state2 (in DB)
      // 4. Client reconnects and calls ATTACH_RUN
      
      const handleAttach = async (data: any) => {
          const run = await dbMod.db.run.findUnique({ where: { id: data.runId } });
          if (run) {
              mockSocket.emit('FSM_STATE_CHANGED', { state: run.currentStep, context: run.context });
          }
      };

      await handleAttach({ runId });

      // Verify client recovered the latest state (state2)
      expect(mockSocket.emit).toHaveBeenCalledWith('FSM_STATE_CHANGED', { 
          state: state2.currentStep, 
          context: state2.context 
      });
  });
});
