import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';

// Mock TransactionManager to avoid DB/Git side effects in FSM logic tests
vi.mock('@/core/transaction.js', () => {
  return {
    TransactionManager: class {
      startTransaction = vi.fn().mockResolvedValue(undefined);
      logAction = vi.fn().mockResolvedValue('test-step-id');
      commitTransaction = vi.fn().mockResolvedValue(undefined);
      abortTransaction = vi.fn().mockResolvedValue(undefined);
      rollbackToStep = vi.fn().mockResolvedValue({});
      static rehydrate = vi.fn().mockResolvedValue({});
    }
  };
});

describe('Orchestrator FSM Integration', () => {
  const defaultInput = {
    prompt: 'test prompt',
    projectName: 'test-project',
    runId: 'test-run-id',
    workspacePath: '/tmp/test-ws',
    gitRepo: undefined as any
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should navigate the happy path from idle to done', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();

    // 1. Idle -> PM
    actor.send({ type: 'START_RUN', ...defaultInput });
    expect(actor.getSnapshot().value).toBe('pm');

    // 2. PM -> Awaiting PM Approval
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'S1', description: 'D1' }] } });
    expect(actor.getSnapshot().value).toBe('awaiting_pm_approval');

    // 3. Approval -> Architect
    actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
    expect(actor.getSnapshot().value).toBe('architect');

    // 4. Architect -> Awaiting Architect Approval
    actor.send({ 
      type: 'ARCHITECT_DONE', 
      architectOutput: { 
        techStack: [], 
        schemaSuggestions: '', 
        instructions: [], 
        conflict_detected: false, 
        conflict_resolutions: null 
      } 
    });
    expect(actor.getSnapshot().value).toBe('awaiting_architect_approval');

    // 5. Approval -> Developer
    actor.send({ type: 'USER_APPROVED' });
    expect(actor.getSnapshot().value).toBe('developer');

    // 6. Developer -> Reviewer
    actor.send({ type: 'DEVELOPER_DONE', files: ['app.js'], entrypointCmd: 'node app.js' });
    expect(actor.getSnapshot().value).toBe('reviewer');

    // 7. Reviewer (First Pass) -> Tester
    actor.send({ type: 'REVIEW_PASS' });
    expect(actor.getSnapshot().value).toBe('tester');

    // 8. Tester -> CI/CD Executor
    actor.send({ type: 'TEST_AUTHORED', files: ['app.test.js'] });
    expect(actor.getSnapshot().value).toBe('ci_cd_executor');

    // 9. Executor -> Done
    actor.send({ type: 'EXECUTION_SUCCESS' });
    expect(actor.getSnapshot().value).toBe('done');

    actor.stop();
  });

  it('should handle REVIEW_FAIL and looping through fixer', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    actor.send({ type: 'START_RUN', ...defaultInput });
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'S1', description: 'D1' }] } });
    actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
    actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
    actor.send({ type: 'USER_APPROVED' });
    actor.send({ type: 'DEVELOPER_DONE', files: ['app.js'] });

    // Review fails -> Fixer
    actor.send({ 
      type: 'REVIEW_FAIL', 
      feedback: 'bug', 
      issues: [{ file: 'app.js', error: 'syntax', severity: 'blocker' }] 
    });
    let state = actor.getSnapshot();
    expect(state.value).toBe('fixer');
    expect(state.context.systemLogs.reviewer).toHaveLength(1);

    // Fixer -> Reviewer
    actor.send({ type: 'FIXER_DONE', files: ['app.js'] });
    state = actor.getSnapshot();
    expect(state.value).toBe('reviewer');
    expect(state.context.currentIteration).toBe(1);

    // Review passes (second time) -> tester (since testsAuthored was never set)
    actor.send({ type: 'REVIEW_PASS' });
    state = actor.getSnapshot();
    expect(state.value).toBe('tester');
    expect(state.context.systemLogs.reviewer).toHaveLength(0);

    actor.stop();
  });

  it('should handle EXECUTION_FAIL and max retries', () => {
    // maxIterations: 2 means 1 retry allowed
    const actor = createActor(agentMachine, { input: { ...defaultInput, maxIterations: 2 } });
    actor.start();
    actor.send({ type: 'START_RUN', ...defaultInput });
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'S1', description: 'D1' }] } });
    actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
    actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
    actor.send({ type: 'USER_APPROVED' });
    actor.send({ type: 'DEVELOPER_DONE', files: ['app.js'] });
    actor.send({ type: 'REVIEW_PASS' });
    actor.send({ type: 'TEST_AUTHORED', files: ['app.test.js'] });

    // Execution fails -> Fixer (iteration 0)
    actor.send({ 
      type: 'EXECUTION_FAIL', 
      feedback: 'test failed', 
      ciCdLogs: { agent: 'ci_cd_executor', exit_code: 1, status: 'fail', stdout: '', stderr: 'err' } 
    });
    expect(actor.getSnapshot().value).toBe('fixer');

    // Fixer -> Reviewer (iteration 1)
    actor.send({ type: 'FIXER_DONE', files: ['app.js'] });
    expect(actor.getSnapshot().value).toBe('reviewer');
    expect(actor.getSnapshot().context.currentIteration).toBe(1);

    // Review fails again (iteration 1 reached max) -> fixer
    actor.send({ type: 'REVIEW_FAIL', feedback: 'bad', issues: [] });
    expect(actor.getSnapshot().value).toBe('fixer');

    // Fixer done while at limit -> awaiting_user_intervention
    actor.send({ type: 'FIXER_DONE', files: ['app.js'] });
    expect(actor.getSnapshot().value).toBe('awaiting_user_intervention');

    // User intervention -> Resets iteration -> Back to Fixer
    actor.send({ type: 'USER_INTERVENTION_PROVIDED', guidance: 'fix it plz' });
    expect(actor.getSnapshot().value).toBe('fixer');
    expect(actor.getSnapshot().context.currentIteration).toBe(0);

    actor.stop();
  });

  it('should handle RETRY_RUN from cancelled state', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    actor.send({ type: 'START_RUN', ...defaultInput });
    
    // Move to cancelled
    actor.send({ type: 'CANCEL_RUN' });
    expect(actor.getSnapshot().value).toBe('cancelled');

    // Trigger RETRY_RUN
    actor.send({ type: 'RETRY_RUN' });
    expect(actor.getSnapshot().value).toBe('pm');

    actor.stop();
  });

  it('should handle RETRY_RUN from failed state (BUG-V fix coverage)', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    actor.send({ type: 'START_RUN', ...defaultInput });
    
    // Simulate an unexpected error leading to the failed state
    actor.send({ type: 'CRITICAL_ERROR' });
    expect(actor.getSnapshot().value).toBe('failed');

    // Trigger RETRY_RUN
    actor.send({ type: 'RETRY_RUN' });
    expect(actor.getSnapshot().value).toBe('pm');

    actor.stop();
  });

  it('should return to the failed step on RETRY_RUN (deep retry)', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    actor.send({ type: 'START_RUN', ...defaultInput });
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'S1', description: 'D1' }] } });
    actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
    actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
    actor.send({ type: 'USER_APPROVED' });
    actor.send({ type: 'DEVELOPER_DONE', files: ['app.js'] });

    // We are now in 'reviewer'
    expect(actor.getSnapshot().value).toBe('reviewer');

    // Simulate CRITICAL_ERROR -> failed
    actor.send({ type: 'CRITICAL_ERROR' });
    expect(actor.getSnapshot().value).toBe('failed');

    // Trigger RETRY_RUN
    actor.send({ type: 'RETRY_RUN' });
    
    // Should return to 'reviewer'!
    expect(actor.getSnapshot().value).toBe('reviewer');

    actor.stop();
  });
});
