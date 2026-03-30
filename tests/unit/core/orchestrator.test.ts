import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';

describe('Orchestrator Actions - Reject/Revise', () => {
  const defaultInput = {
    prompt: 'test prompt',
    projectName: 'test-project',
    runId: 'test-run-id',
    workspacePath: '/tmp/test-ws',
    gitRepo: undefined
  };

  it('should handle USER_REVISED with structured feedback', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    
    // Set some initial output to verify it's captured
    actor.send({ type: 'START_RUN', prompt: defaultInput.prompt, projectName: defaultInput.projectName, runId: defaultInput.runId, workspacePath: defaultInput.workspacePath });
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ title: 'Story A' }] } });
    
    // Send revision
    actor.send({ type: 'USER_REVISED', tweak: 'Make it faster' });
    
    const context = actor.getSnapshot().context;
    // For PM step, revision goes to userRevisions.pm
    const lastFeedback = context.userRevisions.pm[context.userRevisions.pm.length - 1];
    
    expect(lastFeedback).toContain('[Proposed Solution]');
    expect(lastFeedback).toContain('Story A');
    expect(lastFeedback).toContain('[User Revision Prompt]');
    expect(lastFeedback).toContain('Make it faster');
  });

  it('should handle USER_REJECTED (Regenerate) silently', () => {
    const actor = createActor(agentMachine, { input: defaultInput });
    actor.start();
    
    actor.send({ type: 'START_RUN', prompt: defaultInput.prompt, projectName: defaultInput.projectName, runId: defaultInput.runId, workspacePath: defaultInput.workspacePath });
    actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ title: 'Story A' }] } });
    
    const initialPmRevs = actor.getSnapshot().context.userRevisions.pm.length;
    
    // Send rejection
    actor.send({ type: 'USER_REJECTED' });
    
    const context = actor.getSnapshot().context;
    // Feedback should NOT be appended
    expect(context.userRevisions.pm.length).toBe(initialPmRevs);
    expect(context.pmOutput).toBeUndefined();
  });
});
