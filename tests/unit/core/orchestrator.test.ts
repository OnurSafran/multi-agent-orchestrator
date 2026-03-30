import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';

// Mock TransactionManager
vi.mock('@/core/transaction.js', () => {
  const mockTM = {
    checkpoint: vi.fn().mockResolvedValue('hash-123'),
    rollbackToStep: vi.fn().mockResolvedValue({}),
    logAction: vi.fn(),
  };
  return {
    TransactionManager: vi.fn().mockImplementation(function() {
      return mockTM;
    }),
  };
});

describe('core/orchestrator', () => {
  const input = {
    prompt: 'Build a hello world app',
    projectName: 'TestApp',
    runId: 'run-123',
    workspacePath: '/tmp/test-workspace',
    gitRepo: undefined
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should start in idle state', () => {
    const actor = createActor(agentMachine, { input });
    actor.start();
    expect(actor.getSnapshot().value).toBe('idle');
  });

  describe('PM Flow', () => {
    it('should handle USER_REVISED and save feedback', () => {
      const actor = createActor(agentMachine, { input });
      actor.start();
      actor.send({ type: 'START_RUN', ...input });
      actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
      expect(actor.getSnapshot().value).toBe('awaiting_pm_approval');
      
      // USER_REVISED calls saveTweak
      actor.send({ type: 'USER_REVISED', tweak: 'Please add more stories' });
      expect(actor.getSnapshot().value).toBe('pm');
      expect(actor.getSnapshot().context.userRevisions.pm).toHaveLength(1);
    });

    it('should handle USER_REJECTED and reset context', () => {
        const actor = createActor(agentMachine, { input });
        actor.start();
        actor.send({ type: 'START_RUN', ...input });
        actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
        actor.send({ type: 'USER_REJECTED' });
        expect(actor.getSnapshot().value).toBe('pm');
        expect(actor.getSnapshot().context.pmOutput).toBeUndefined();
    });
  });

  describe('Reviewer and Test Authoring', () => {
    it('should transition to tester if needsTestAuthored is true on REVIEW_PASS', () => {
      const actor = createActor(agentMachine, { input });
      actor.start();
      actor.send({ type: 'START_RUN', ...input });
      
      // Setup state for reviewer
      actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
      actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
      actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
      actor.send({ type: 'USER_APPROVED' });
      actor.send({ type: 'DEVELOPER_DONE', files: [] });
      
      expect(actor.getSnapshot().value).toBe('reviewer');

      // Default state for testsAuthored is false, so it should go to tester
      actor.send({ type: 'REVIEW_PASS' });
      expect(actor.getSnapshot().value).toBe('tester');
    });

    it('should transition to ci_cd_executor if tests are authored', () => {
        const actor = createActor(agentMachine, { input });
        actor.start();
        actor.send({ type: 'START_RUN', ...input });
        
        // Setup state for reviewer
        actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
        actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
        actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
        actor.send({ type: 'USER_APPROVED' });
        actor.send({ type: 'DEVELOPER_DONE', files: [] });
        
        expect(actor.getSnapshot().value).toBe('reviewer');

        // Go to tester and authorize
        actor.send({ type: 'REVIEW_PASS' }); 
        expect(actor.getSnapshot().value).toBe('tester');
        
        actor.send({ type: 'TEST_AUTHORED', files: ['tests/app.test.js'] });
        // tester on TEST_AUTHORED target ci_cd_executor
        expect(actor.getSnapshot().value).toBe('ci_cd_executor');
        expect(actor.getSnapshot().context.testsAuthored).toBe(true);

        // Success goes to done
        actor.send({ type: 'EXECUTION_SUCCESS' });
        expect(actor.getSnapshot().value).toBe('done');
      });
  });

  describe('Retry and Fixer Loop', () => {
    it('should transition from ci_cd_executor to fixer on execution fail and back through reviewer', () => {
        const actor = createActor(agentMachine, { input });
        actor.start();
        actor.send({ type: 'START_RUN', ...input });
        actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
        actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
        actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
        actor.send({ type: 'USER_APPROVED' });
        actor.send({ type: 'DEVELOPER_DONE', files: [] });
        
        // Skip tester for this test by forcing testsAuthored (requires internal logic mock or event)
        // Let's just go through tester
        actor.send({ type: 'REVIEW_PASS' });
        actor.send({ type: 'TEST_AUTHORED', files: ['t.js'] });
        expect(actor.getSnapshot().value).toBe('ci_cd_executor');

        actor.send({ type: 'EXECUTION_FAIL', feedback: 'Tests failed' });
        expect(actor.getSnapshot().value).toBe('fixer');

        actor.send({ type: 'FIXER_DONE', files: [] });
        expect(actor.getSnapshot().value).toBe('reviewer');
    });

    it('should stop at awaiting_user_intervention if max iterations reached', () => {
        const actor = createActor(agentMachine, { input: { ...input, maxIterations: 1 } });
        actor.start();
        actor.send({ type: 'START_RUN', ...input, maxIterations: 1 });
        
        // Init context uses the event maxIterations
        // Set iteration count manually via events if possible, or just mock guard
        
        // Actually, let's just trigger a fixer loop
        actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
        actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
        actor.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
        actor.send({ type: 'USER_APPROVED' });
        actor.send({ type: 'DEVELOPER_DONE', files: [] });
        actor.send({ type: 'REVIEW_FAIL', feedback: 'bad' });
        
        expect(actor.getSnapshot().value).toBe('fixer');
        
        // First loop: currentIteration 0, maxIterations 1. canRetry: 0 < 1-1 = false
        actor.send({ type: 'FIXER_DONE', files: [] });
        expect(actor.getSnapshot().value).toBe('awaiting_user_intervention');
    });
  });
});
