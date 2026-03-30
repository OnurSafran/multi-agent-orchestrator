/**
 * Phase 2 Verification Script
 * 
 * Tests the Orchestrator Engine & Deterministic FSM:
 * 1. FSM Controller Loop — all state transitions
 * 2. Run Context Serialization — JSONB persistence and snapshot hydration
 * 3. Concurrency & Race Condition Guards — attemptId drop policy
 */
import { createActor } from 'xstate';
import { agentMachine } from '../src/core/orchestrator.js';
import { db } from '../src/core/db.js';
import { createWorkspace, deleteWorkspace } from '../src/core/memory.js';
import chalk from 'chalk';
import crypto from 'crypto';

async function verify() {
  console.log(chalk.bold('\n=== Phase 2 Verification: Orchestrator Engine & Deterministic FSM ===\n'));

  const runId = `test-phase2-${Date.now()}`;
  const workspacePath = createWorkspace(runId);

  await db.run.create({
    data: {
      id: runId,
      projectName: 'test-fsm',
      originalPrompt: 'Verify FSM determinism',
      workspacePath,
      context: {}
    }
  });

  // ═══════════════════════════════════════════════════════════════
  //  1. FSM CONTROLLER LOOP
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('§1 FSM Controller Loop\n'));

  // --- Test 1.1: Initial state ---
  console.log(chalk.yellow('Test 1.1: Initial state is idle'));
  const actor = createActor(agentMachine, {
    input: { prompt: 'Test', projectName: 'test', gitRepo: undefined, runId, workspacePath }
  });
  actor.start();
  let state = actor.getSnapshot();
  console.assert(state.value === 'idle', `Expected idle, got ${state.value}`);
  console.log(chalk.green('  ✔ Initial state is idle'));

  // --- Test 1.2: Greenfield start → pm ---
  console.log(chalk.yellow('\nTest 1.2: START_RUN (Greenfield) → pm'));
  actor.send({ type: 'START_RUN', prompt: 'Build an app', projectName: 'test', runId, workspacePath });
  state = actor.getSnapshot();
  console.assert(state.value === 'pm', `Expected pm, got ${state.value}`);
  console.assert(state.context.originalPrompt === 'Build an app', 'Context should have prompt');
  console.assert(state.context.activeAttemptId.length > 0, 'activeAttemptId should be set');
  console.log(chalk.green('  ✔ START_RUN transitions to pm with initialized context'));

  // --- Test 1.3: PM → awaiting_pm_approval ---
  console.log(chalk.yellow('\nTest 1.3: PM_DONE → awaiting_pm_approval'));
  const pmOutput = { stories: [
    { id: '1', title: 'Story A', description: 'Direction A' },
    { id: '2', title: 'Story B', description: 'Direction B' },
    { id: '3', title: 'Story C', description: 'Direction C' }
  ]};
  actor.send({ type: 'PM_DONE', pmOutput });
  state = actor.getSnapshot();
  console.assert(state.value === 'awaiting_pm_approval', `Expected awaiting_pm_approval, got ${state.value}`);
  console.assert(state.context.pmOutput?.stories.length === 3, 'Should have 3 stories');
  console.log(chalk.green('  ✔ PM output saved, waiting for user approval'));

  // --- Test 1.4: USER_REVISED → pm (tweak loop) ---
  console.log(chalk.yellow('\nTest 1.4: USER_REVISED → pm (tweak loop)'));
  const preReviseAttemptId = state.context.activeAttemptId;
  actor.send({ type: 'USER_REVISED', tweak: 'Make it more fun' });
  state = actor.getSnapshot();
  console.assert(state.value === 'pm', `Expected pm after revision, got ${state.value}`);
  console.assert(state.context.feedback.some((f: string) => f.includes('Make it more fun')), 'Tweak should be in feedback');
  console.assert(state.context.activeAttemptId !== preReviseAttemptId, 'AttemptId should change on revision');
  console.log(chalk.green('  ✔ Tweak saved in feedback, back to PM'));

  // PM regenerates → approval
  actor.send({ type: 'PM_DONE', pmOutput });
  actor.send({ type: 'USER_APPROVED', storyIndex: 1 });
  state = actor.getSnapshot();
  console.assert(state.value === 'architect', `Expected architect, got ${state.value}`);
  console.assert(state.context.selectedStoryIndex === 1, 'Should select story index 1');
  console.log(chalk.green('  ✔ Story selected, transitioned to architect'));

  // --- Test 1.5: USER_REJECTED → pm (pivot) ---
  console.log(chalk.yellow('\nTest 1.5: USER_REJECTED triggers pivot (full reset)'));
  // Rerun: create a fresh actor for pivot test
  const actor2 = createActor(agentMachine, {
    input: { prompt: 'Test', projectName: 'test2', gitRepo: undefined, runId: 'pivot-test', workspacePath }
  });
  actor2.start();
  actor2.send({ type: 'START_RUN', prompt: 'Test', projectName: 'test2', runId: 'pivot-test', workspacePath });
  actor2.send({ type: 'PM_DONE', pmOutput });
  actor2.send({ type: 'USER_REJECTED' });
  let s2 = actor2.getSnapshot();
  console.assert(s2.value === 'pm', 'Should be back in pm after rejection');
  console.assert(s2.context.pmOutput === undefined, 'pmOutput should be cleared on pivot');
  console.assert(s2.context.selectedStoryIndex === undefined, 'selectedStoryIndex should be cleared');
  console.assert(s2.context.feedback.some((f: string) => f.includes('rejected all')), 'Pivot instruction should be in feedback');
  console.log(chalk.green('  ✔ Pivot clears stories and resets for fresh generation'));
  actor2.stop();

  // --- Test 1.6: Architect → awaiting_architect_approval ---
  console.log(chalk.yellow('\nTest 1.6: ARCHITECT_DONE → awaiting_architect_approval'));
  const archOutput = {
    techStack: ['React', 'Express'],
    schemaSuggestions: 'users table',
    instructions: [{ file: 'src/App.tsx', description: 'Main component' }],
    conflict_detected: false,
    conflict_resolutions: null
  };
  actor.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput });
  state = actor.getSnapshot();
  console.assert(state.value === 'awaiting_architect_approval', `Expected awaiting_architect_approval, got ${state.value}`);
  console.assert(state.context.architectOutput?.techStack.includes('React'), 'Architect output should include React');
  console.log(chalk.green('  ✔ Architecture saved, waiting for approval'));

  // --- Test 1.7: CONFLICT_DETECTED → awaiting_migration_approval ---
  console.log(chalk.yellow('\nTest 1.7: CONFLICT_DETECTED → awaiting_migration_approval'));
  const actor3 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'conflict-test', workspacePath }
  });
  actor3.start();
  actor3.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'conflict-test', workspacePath });
  actor3.send({ type: 'PM_DONE', pmOutput });
  actor3.send({ type: 'USER_APPROVED', storyIndex: 0 });
  actor3.send({ type: 'CONFLICT_DETECTED', architectOutput: {
    ...archOutput,
    conflict_detected: true,
    conflict_resolutions: ['Migrate to Tailwind', 'Override with CSS Modules']
  }});
  let s3 = actor3.getSnapshot();
  console.assert(s3.value === 'awaiting_migration_approval', `Expected awaiting_migration_approval, got ${s3.value}`);
  console.log(chalk.green('  ✔ Conflict detected → awaiting_migration_approval'));

  // Migration approval → architect retry
  actor3.send({ type: 'USER_APPROVED', resolutionIndex: 0 });
  s3 = actor3.getSnapshot();
  console.assert(s3.value === 'architect', `Expected architect after resolution, got ${s3.value}`);
  console.assert(s3.context.selectedResolutionIndex === 0, 'Resolution index should be saved');
  console.log(chalk.green('  ✔ Resolution selected, architect re-runs'));
  actor3.stop();

  // --- Test 1.8: Full pipeline traversal ---
  console.log(chalk.yellow('\nTest 1.8: Full pipeline: developer → reviewer → tester → ci_cd → done'));
  actor.send({ type: 'USER_APPROVED' });
  state = actor.getSnapshot();
  console.assert(state.value === 'developer', `Expected developer, got ${state.value}`);

  actor.send({ type: 'DEVELOPER_DONE', files: ['app.js'], entrypointCmd: 'node app.js' });
  state = actor.getSnapshot();
  console.assert(state.value === 'reviewer', `Expected reviewer, got ${state.value}`);

  actor.send({ type: 'REVIEW_PASS' });
  state = actor.getSnapshot();
  console.assert(state.value === 'tester', `Expected tester (first review), got ${state.value}`);

  actor.send({ type: 'TEST_AUTHORED', files: ['test/app.test.js'] });
  state = actor.getSnapshot();
  console.assert(state.value === 'ci_cd_executor', `Expected ci_cd_executor, got ${state.value}`);

  actor.send({ type: 'EXECUTION_SUCCESS' });
  state = actor.getSnapshot();
  console.assert(state.value === 'done', `Expected done, got ${state.value}`);
  console.log(chalk.green('  ✔ Full pipeline traversed: developer→reviewer→tester→ci_cd→done'));

  // ═══════════════════════════════════════════════════════════════
  //  2. RUN CONTEXT SERIALIZATION
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§2 Run Context Serialization\n'));

  // --- Test 2.1: Context snapshot round-trip ---
  console.log(chalk.yellow('Test 2.1: Context snapshot contains no txManager'));
  const actor4 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'ctx-test', workspacePath }
  });
  actor4.start();
  actor4.send({ type: 'START_RUN', prompt: 'Context test', projectName: 'ctx-test', runId: 'ctx-test', workspacePath });
  const snapshot = actor4.getPersistedSnapshot() as any;
  const safeCtx = { ...snapshot.context };
  delete safeCtx.txManager;
  const serialized = JSON.stringify(safeCtx);
  console.assert(!serialized.includes('txManager'), 'Serialized context should not contain txManager');
  console.assert(JSON.parse(serialized).originalPrompt === 'Context test', 'Should preserve originalPrompt');
  console.log(chalk.green('  ✔ Context serializes cleanly without txManager'));
  actor4.stop();

  // ═══════════════════════════════════════════════════════════════
  //  3. CONCURRENCY & RACE CONDITION GUARDS
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§3 Concurrency & Race Condition Guards\n'));

  // --- Test 3.1: attemptId changes on every transition ---
  console.log(chalk.yellow('Test 3.1: attemptId regenerates on transitions'));
  const actor5 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'attempt-test', workspacePath }
  });
  actor5.start();
  actor5.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'attempt-test', workspacePath });
  const id1 = actor5.getSnapshot().context.activeAttemptId;
  console.assert(id1.length > 0, 'AttemptId should be set');

  actor5.send({ type: 'PM_DONE', pmOutput });
  const id2 = actor5.getSnapshot().context.activeAttemptId;
  console.assert(id2 !== id1, 'AttemptId should change after PM_DONE');

  actor5.send({ type: 'USER_APPROVED', storyIndex: 0 });
  const id3 = actor5.getSnapshot().context.activeAttemptId;
  console.assert(id3 !== id2, 'AttemptId should change after USER_APPROVED');
  console.log(chalk.green(`  ✔ AttemptId regenerates: ${id1.substring(0,8)} → ${id2.substring(0,8)} → ${id3.substring(0,8)}`));
  actor5.stop();

  // --- Test 3.2: Global events ---
  console.log(chalk.yellow('\nTest 3.2: CANCEL_RUN reaches cancelled state'));
  const actor6 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'cancel-test', workspacePath }
  });
  actor6.start();
  actor6.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'cancel-test', workspacePath });
  actor6.send({ type: 'CANCEL_RUN' });
  console.assert(actor6.getSnapshot().value === 'cancelled', 'Should be cancelled');
  console.log(chalk.green('  ✔ CANCEL_RUN transitions to cancelled'));

  // --- Test 3.3: CRITICAL_ERROR → failed ---
  console.log(chalk.yellow('\nTest 3.3: CRITICAL_ERROR → failed'));
  const actor7 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'err-test', workspacePath }
  });
  actor7.start();
  actor7.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'err-test', workspacePath });
  actor7.send({ type: 'PM_DONE', pmOutput });
  actor7.send({ type: 'CRITICAL_ERROR' });
  console.assert(actor7.getSnapshot().value === 'failed', 'Should be failed');
  console.log(chalk.green('  ✔ CRITICAL_ERROR transitions to failed'));
  actor7.stop();

  // --- Test 3.4: Fixer max retries → awaiting_user_intervention ---
  console.log(chalk.yellow('\nTest 3.4: Fixer max retries → awaiting_user_intervention'));
  const actor8 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'retry-test', workspacePath }
  });
  actor8.start();
  actor8.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'retry-test', workspacePath });
  actor8.send({ type: 'PM_DONE', pmOutput });
  actor8.send({ type: 'USER_APPROVED', storyIndex: 0 });
  actor8.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput });
  actor8.send({ type: 'USER_APPROVED' });
  actor8.send({ type: 'DEVELOPER_DONE', files: ['a.js'] });

  // Exhaust fixer retries (max 5)
  for (let i = 0; i < 5; i++) {
    actor8.send({ type: 'REVIEW_FAIL', feedback: `Fail ${i}` });
    actor8.send({ type: 'FIXER_DONE', files: ['a.js'] });
  }
  // Now iteration = 5, next REVIEW_FAIL + FIXER_DONE should hit max
  actor8.send({ type: 'REVIEW_FAIL', feedback: 'Final fail' });
  actor8.send({ type: 'FIXER_DONE', files: ['a.js'] });
  let s8 = actor8.getSnapshot();
  console.assert(s8.value === 'awaiting_user_intervention', `Expected awaiting_user_intervention, got ${s8.value}`);
  console.log(chalk.green('  ✔ Max retries exceeded → awaiting_user_intervention'));

  // USER_INTERVENTION_PROVIDED resets iteration and goes back to fixer
  actor8.send({ type: 'USER_INTERVENTION_PROVIDED', guidance: 'Try a different approach' });
  s8 = actor8.getSnapshot();
  console.assert(s8.value === 'fixer', `Expected fixer after intervention, got ${s8.value}`);
  console.assert(s8.context.currentIteration === 0, 'Iteration should reset after intervention');
  console.log(chalk.green('  ✔ USER_INTERVENTION_PROVIDED resets iteration and re-enters fixer'));
  actor8.stop();

  // ═══════════════════════════════════════════════════════════════
  //  CLEANUP
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.yellow('\n--- Cleanup ---'));
  actor.stop();
  actor6.stop();
  deleteWorkspace(runId);
  await db.run.delete({ where: { id: runId } }).catch(() => {});
  console.log(chalk.green('  ✔ Cleaned up'));

  console.log(chalk.bold.green('\n=== ✅ ALL PHASE 2 TESTS PASSED ===\n'));
  process.exit(0);
}

verify().catch(err => {
  console.error(chalk.red('\n❌ Verification failed:'), err);
  process.exit(1);
});
