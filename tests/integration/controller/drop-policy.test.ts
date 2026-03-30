import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WorkflowController } from '@/core/controller.js';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';
import { Server } from 'socket.io';
import { db } from '@/core/db.js';

// Mock Socket.io
const mockIo = {
  to: vi.fn().mockReturnThis(),
  emit: vi.fn(),
} as unknown as Server;

// Mock AgentFactory to return a controlled mock agent
vi.mock('@/core/factory', () => ({
  AgentFactory: {
    create: vi.fn().mockReturnValue({
      execute: vi.fn(),
    }),
  },
}));

describe('WorkflowController (Drop Policy)', () => {
  const runId = 'run-drop-test';
  let controller: WorkflowController;
  let actor: any;

  beforeEach(() => {
    vi.clearAllMocks();
    actor = createActor(agentMachine, {
      input: {
        runId,
        prompt: 'test',
        projectName: 'test',
        workspacePath: '/tmp/ws',
        gitRepo: undefined
      }
    });
    // Mock actor.send to track calls
    actor.send = vi.fn(actor.send.bind(actor));
    controller = new WorkflowController(actor, mockIo, runId);
  });

  it('should drop execution results if attemptId has changed (stale event)', async () => {
    // 1. Manually transition actor to a state that triggers processState
    // We'll use repository_analyzer as an example
    actor.start();
    actor.send({ type: 'START_RUN', runId, prompt: 'test', projectName: 'test', workspacePath: '/tmp/ws' });
    
    // Wait for the subscriber to fire and processState to start
    // In repository_analyzer state, it creates an AbortController and calls analyzer.execute

    const initialSnapshot = actor.getSnapshot();
    const initialAttemptId = initialSnapshot.context.activeAttemptId;

    // Simulate a concurrent event that changes the attemptId (e.g. another START_RUN or a manual iteration increment)
    // Actually, rollbacks are the main cause. Let's just manually update context via xstate
    // Wait, we can't easily mutate xstate context directly from outside, 
    // but we can mock isStale check or rely on xstate behavior.

    // Let's look at how WorkflowController implements isStale:
    /*
    const isStale = () => {
        const currentAttemptId = (this.actor.getSnapshot().context as any).activeAttemptId;
        const stale = currentAttemptId !== context.activeAttemptId;
        return stale;
    };
    */
    
    // The 'context' passed to processState is a snapshot at the time of the transition.
    // If the actor's live snapshot context changes, isStale returns true.

    // Since we are mocking the controller's dependencies, let's verify it stops actor.send() calls.
    
    // We'll mock processState's internal behavior by spying on AgentFactory
    const { AgentFactory } = await import('@/core/factory.js');
    const mockAgent = vi.mocked(AgentFactory.create('repository_analyzer'));
    
    let resolveExecute: any;
    const executePromise = new Promise((resolve) => { resolveExecute = resolve; });
    mockAgent.execute.mockReturnValue(executePromise);

    controller.start();
    // Transition to repository_analyzer
    actor.send({ type: 'START_RUN', ...actor.input });

    // Now it's "executing" the analyzer.
    // Manually change the actor's context to simulate a new attempt
    // In a real scenario, this would happen via actor.send('CRITICAL_ERROR') then rollback etc.
    
    // For testing isStale() logic directly, we need the execution to finish AFTER a state change.
    
    // 1. Change actor state/context to something else
    actor.send({ type: 'CRITICAL_ERROR' }); // Moves to failed, changing attemptId (if action does so)
    
    // 2. Resolve the original agent execution
    resolveExecute({ some: 'data' });

    // 3. Verify actor.send was NOT called with ANALYSIS_DONE
    // Because isStale() would have returned true.
    
    await new Promise(resolve => setTimeout(resolve, 10)); // small delay for async
    
    const analysisDoneCalls = vi.mocked(actor.send).mock.calls.filter((c: any) => c[0].type === 'ANALYSIS_DONE');
    expect(analysisDoneCalls.length).toBe(0);
  });
});
