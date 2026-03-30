import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { WorkflowController } from '../../src/core/controller.js';
import * as dbMod from '../../src/core/db.js';
import * as memoryMod from '../../src/core/memory.js';
import { AgentFactory } from '../../src/core/factory.js';
import { createActor } from 'xstate';
import { agentMachine } from '../../src/core/orchestrator.js';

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
      findMany: vi.fn().mockResolvedValue([])
    }
  }
}));

vi.mock('../../src/core/memory.js', () => ({
  createWorkspace: vi.fn().mockReturnValue('/tmp/workspace'),
  deleteWorkspace: vi.fn(),
  listWorkspaceFiles: vi.fn().mockReturnValue([]),
  getLatestCommitHash: vi.fn().mockReturnValue('sha-123')
}));

const { mockAgent } = vi.hoisted(() => {
  return {
    mockAgent: {
      execute: vi.fn().mockImplementation(() => new Promise((resolve) => {
          // This promise SHOULD be aborted by the controller
          setTimeout(() => resolve({ agent: 'ci_cd_executor', exit_code: 0, status: 'pass', stdout: '', stderr: '' }), 2000);
      }))
    }
  };
});

vi.mock('../../src/core/factory.js', () => ({
    AgentFactory: {
        create: vi.fn().mockReturnValue(mockAgent)
    }
}));


describe('Socket Handler Comprehensive Audit', () => {
  let io: Server;
  const runId = 'run-socket-test';

  beforeEach(() => {
    vi.clearAllMocks();
    const httpServer = createServer();
    io = new Server(httpServer);
  });

  afterEach(() => {
    io.close();
  });

  it('FSM should transition on USER_REVISED in awaiting_architect_approval (Bug-S2)', async () => {
    const actor = createActor(agentMachine, {
      input: { runId, projectName: 'test', prompt: 'test', workspacePath: '/tmp', gitRepo: undefined }
    });
    actor.start();
    
    // Manually jump to awaiting_architect_approval
    const snapshot = actor.getPersistedSnapshot();
    (snapshot as any).value = 'awaiting_architect_approval';
    
    const restoredActor = createActor(agentMachine, { 
      snapshot,
      input: { runId, projectName: 'test', prompt: 'test', workspacePath: '/tmp', gitRepo: undefined }
    });
    restoredActor.start();
    
    expect(restoredActor.getSnapshot().value).toBe('awaiting_architect_approval');
    
    // Send USER_REVISED
    restoredActor.send({ type: 'USER_REVISED', tweak: 'make it faster' });
    
    // CURRENT STATUS: Stays in 'awaiting_architect_approval'
    expect(restoredActor.getSnapshot().value).toBe('architect');
  });

  it('WorkflowController.stop() should trigger AbortSignal on active agents (Bug-S1)', async () => {
      const actor = createActor(agentMachine, {
        input: { runId, projectName: 'test', prompt: 'test', workspacePath: '/tmp', gitRepo: undefined }
      });
      const controller = new WorkflowController(actor, io, runId);
      
      // Mock db.run.update to prevent it from failing
      vi.mocked(dbMod.db.run.update).mockResolvedValue({} as any);
      vi.mocked(dbMod.db.run.findUnique).mockResolvedValue({ id: runId, workspacePath: '/tmp' } as any);

      // Force state to ci_cd_executor
      const snapshot = actor.getPersistedSnapshot();
      (snapshot as any).value = 'ci_cd_executor';
      
      const restoredActor = createActor(agentMachine, { 
        snapshot,
        input: { runId, projectName: 'test', prompt: 'test', workspacePath: '/tmp', gitRepo: undefined }
      });
      const restoredController = new WorkflowController(restoredActor, io, runId);
      
      restoredController.start();

      // Wait for processState to trigger agent.execute
      await new Promise(r => setTimeout(r, 100));
      
      expect(mockAgent.execute).toHaveBeenCalled();
      const call = vi.mocked(mockAgent.execute).mock.calls[0];
      if (!call) throw new Error("mockAgent.execute was not called");
      const signal = call[1] as AbortSignal;
      
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);

      // Now stop the controller
      restoredController.stop();

      // The signal should be aborted
      expect(signal.aborted).toBe(true);
  });

  it('ROLLBACK_TO_STEP should trigger handleRollbackComplete and re-hydrate (Bug-S4)', async () => {
      // Mock db.run.findUnique for the rollback fetch
      // Use a real snapshot from a dummy actor to ensure XState v5 compatibility
      const dummyActor = createActor(agentMachine, {
        input: { runId, projectName: 'test', prompt: 'test', workspacePath: '/tmp', gitRepo: undefined }
      });
      const snapshot = dummyActor.getPersistedSnapshot() as any;
      snapshot.value = 'pm';
      
      vi.mocked(dbMod.db.run.findUnique).mockResolvedValue({ 
          id: runId, 
          workspacePath: '/tmp',
          lastSnapshot: JSON.stringify(snapshot)
      } as any);
      vi.mocked(dbMod.db.run.update).mockResolvedValue({} as any);

      const mockTx = { rollbackToStep: vi.fn().mockResolvedValue({}) };

      const actor = createActor(agentMachine, {
        input: { 
          runId, 
          projectName: 'test', 
          prompt: 'test', 
          workspacePath: '/tmp', 
          gitRepo: undefined 
        }
      });
      
      // Inject txManager into initial context
      (actor.getSnapshot().context as any).txManager = mockTx;

      const controller = new WorkflowController(actor, io, runId);
      controller.start();

      // Trigger ROLLBACK_TO_STEP on the actor
      actor.send({ type: 'ROLLBACK_TO_STEP', stepId: 'step-1' });
      
      // Since doRollback is a promise, we need to wait long enough
      await new Promise(r => setTimeout(r, 200));
      
      // Expect that handleRollbackComplete was called (via detector in start())
      // which should have fetched the snapshot.
      expect(dbMod.db.run.findUnique).toHaveBeenCalled();
  });
});




