import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { WorkflowController } from '../../src/core/controller.js';
import { createActor } from 'xstate';
import { agentMachine } from '../../src/core/orchestrator.js';
import * as dbMod from '../../src/core/db.js';

// Mock DB
vi.mock('../../src/core/db.js', () => ({
  db: {
    run: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn(),
      create: vi.fn(),
      delete: vi.fn()
    }
  }
}));

describe('Performance: Telemetry Latency', () => {
  let io: Server;
  const runId = 'perf-latency-run';

  beforeEach(() => {
    vi.clearAllMocks();
    const httpServer = createServer();
    io = new Server(httpServer);
  });

  afterEach(() => {
    io.close();
  });

  it('should emit FSM_STATE_CHANGED event within 100ms of state transition', async () => {
    const actor = createActor(agentMachine, {
      input: { runId, projectName: 'perf', prompt: 'latency test', workspacePath: '/tmp/ws', gitRepo: undefined }
    });
    
    // We'll capture the time when the FSM state changes and when the socket emits.
    // However, the WorkflowController handles both.
    // Let's refine the controller to use a spy on the socket.
    const controller = new WorkflowController(actor, io, runId);
    
    return new Promise<void>((resolve, reject) => {
      let start: number;

      // Mock the socket emission to capture time
      const roomEmitSpy = vi.spyOn(io, 'to');
      
      // We'll use a snapshot to jump to a state and see how long it takes to emit
      const snapshot = actor.getPersistedSnapshot() as any;
      snapshot.value = 'pm';
      const restoredActor = createActor(agentMachine, { snapshot });
      const restoredController = new WorkflowController(restoredActor, io, runId);

      // We'll override the emit method of the mock room object
      // This is a bit tricky with Socket.io mocks. 
      // Let's use a timer inside the subscription instead.
      
      restoredActor.subscribe((state) => {
        if (state.value === 'pm') {
           start = performance.now();
        }
      });

      // Simulating what happens in Controller.ts:102
      // io.to(this.runId).emit('FSM_STATE_CHANGED', { state: state.value, context: safeSocketContext });
      
      vi.spyOn(io, 'to').mockImplementation((room) => {
          if (room === runId) {
              return {
                  emit: (event: string, data: any) => {
                      if (event === 'FSM_STATE_CHANGED' && data.state === 'pm') {
                          const end = performance.now();
                          const latency = end - start;
                          console.log(`[Latency Test] FSM_STATE_CHANGED: ${latency.toFixed(2)}ms`);
                          try {
                            expect(latency).toBeLessThan(100);
                            resolve();
                          } catch (e) {
                            reject(e);
                          }
                      }
                  }
              } as any;
          }
          return { emit: vi.fn() } as any;
      });

      restoredController.start();
    });
  });
});
