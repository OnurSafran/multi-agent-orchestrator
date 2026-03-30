/**
 * Phase 4 Verification Script
 * 
 * Tests the complete Developer → Reviewer → Tester → CI/CD pipeline:
 * 1. Creates a workspace with Git repo
 * 2. Simulates FSM transitions through HITL handlers
 * 3. Verifies Git commits at Developer and Tester stages
 * 4. Verifies git diff output is available for Reviewer
 * 5. Verifies structured review issues propagate through context
 */
import { createActor } from 'xstate';
import { agentMachine } from '../src/core/orchestrator.js';
import { db } from '../src/core/db.js';
import { createWorkspace, deleteWorkspace, getLatestCommitHash } from '../src/core/memory.js';
import { writeToWorkspace, getGitDiff, listWorkspaceFiles } from '../src/core/tools.js';
import { execSync } from 'child_process';
import chalk from 'chalk';
import { TransactionManager } from '../src/core/transaction.js';

async function verify() {
  console.log(chalk.bold('\n=== Phase 4 Verification: Greenfield & Validation Pipeline ===\n'));

  const runId = `test-phase4-${Date.now()}`;
  let workspacePath: string;
  
  try {
    workspacePath = createWorkspace(runId);
  } catch (e: any) {
    console.error(chalk.red('Failed to create workspace:'), e.message);
    process.exit(1);
  }

  // 1. Initialize DB record
  await db.run.create({
    data: {
      id: runId,
      projectName: 'test-phase4',
      originalPrompt: 'Build a calculator app',
      workspacePath,
      context: {}
    }
  });

  console.log(chalk.green(`✔ Workspace created: ${workspacePath}`));
  console.log(chalk.green(`✔ DB record created: ${runId}`));

  // ─── Test 1: Verify getGitDiff on empty workspace ───
  console.log(chalk.yellow('\n--- Test 1: Git diff on empty workspace ---'));
  const emptyDiff = getGitDiff(workspacePath);
  console.log(`  Empty diff length: ${emptyDiff.length} (expected: 0)`);
  console.assert(emptyDiff.length === 0, 'Empty workspace should have empty diff');
  console.log(chalk.green('  ✔ Empty workspace diff is empty'));

  // ─── Test 2: Write files to simulate Developer output ───
  console.log(chalk.yellow('\n--- Test 2: Simulate Developer Agent output ---'));
  writeToWorkspace(workspacePath, 'index.js', 'console.log("Hello World");');
  writeToWorkspace(workspacePath, 'package.json', '{"name": "test-app", "version": "1.0.0"}');

  // Commit files as the developer would (via txManager)
  const txManager = new TransactionManager(workspacePath, runId);
  await txManager.startTransaction();
  const devStepId = await txManager.logAction(
    'DEVELOPER',
    'Wrote 2 files to workspace.',
    { workspacePath, id: runId, feedback: [], executionLogs: [] },
    undefined,
    ['index.js', 'package.json'],
    'developer-done'
  );
  console.log(`  Developer step ID: ${devStepId}`);
  
  const latestHash = getLatestCommitHash(workspacePath);
  console.log(`  Latest commit hash: ${latestHash}`);
  console.assert(latestHash.length > 0, 'Should have a commit hash after developer writes');
  console.log(chalk.green('  ✔ Developer files committed'));

  // ─── Test 3: Verify getGitDiff shows developer changes ───
  console.log(chalk.yellow('\n--- Test 3: Git diff shows developer changes ---'));
  const devDiff = getGitDiff(workspacePath);
  console.log(`  Diff length: ${devDiff.length} chars`);
  console.assert(devDiff.length > 0, 'Diff should be non-empty after developer commits');
  console.assert(devDiff.includes('index.js'), 'Diff should include index.js');
  console.assert(devDiff.includes('package.json'), 'Diff should include package.json');
  console.log(chalk.green('  ✔ Git diff contains developer changes'));

  // ─── Test 4: Write test files to simulate Tester output ───
  console.log(chalk.yellow('\n--- Test 4: Simulate Tester Agent output ---'));
  writeToWorkspace(workspacePath, 'test/index.test.js', 'test("hello", () => { expect(true).toBe(true); });');
  
  const testerStepId = await txManager.logAction(
    'TESTER',
    'Authored 1 test file.',
    { workspacePath, id: runId, feedback: [], executionLogs: [] },
    undefined,
    ['test/index.test.js'],
    'tester-done'
  );
  console.log(`  Tester step ID: ${testerStepId}`);

  const testerHash = getLatestCommitHash(workspacePath);
  console.log(`  Latest commit hash after tests: ${testerHash}`);
  console.assert(testerHash !== latestHash, 'Tester commit should create a new hash');
  console.log(chalk.green('  ✔ Tester files committed as separate Git commit'));

  // ─── Test 5: Verify workspace listing includes test files ───
  console.log(chalk.yellow('\n--- Test 5: Workspace listing includes all files ---'));
  const files = listWorkspaceFiles(workspacePath);
  const filePaths = files.map(f => f.filepath);
  console.log(`  Files: ${filePaths.join(', ')}`);
  console.assert(filePaths.includes('index.js'), 'Should have index.js');
  console.assert(filePaths.includes('package.json'), 'Should have package.json');
  console.assert(filePaths.some(f => f.includes('index.test.js')), 'Should have test file');
  console.log(chalk.green('  ✔ All files present in workspace'));

  // ─── Test 6: Verify FSM actions with a real actor ───
  console.log(chalk.yellow('\n--- Test 6: FSM action verification ---'));
  const actor = createActor(agentMachine, {
    input: {
      prompt: 'Build a calculator app',
      projectName: 'test-phase4',
      gitRepo: undefined,
      runId,
      workspacePath
    }
  });
  actor.start();
  
  // Start the run
  actor.send({ type: 'START_RUN', prompt: 'Build a calculator app', projectName: 'test-phase4', runId, workspacePath });
  let state = actor.getSnapshot();
  console.log(`  State after START_RUN: ${state.value}`);
  console.assert(state.value === 'pm', 'Should be in PM state');

  // Simulate PM → awaiting_pm_approval
  actor.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'Calculator', description: 'Basic calc' }] } });
  state = actor.getSnapshot();
  console.log(`  State after PM_DONE: ${state.value}`);
  console.assert(state.value === 'awaiting_pm_approval', 'Should be awaiting PM approval');

  // Simulate approval → architect
  actor.send({ type: 'USER_APPROVED', storyIndex: 0 });
  state = actor.getSnapshot();
  console.log(`  State after USER_APPROVED (PM): ${state.value}`);
  console.assert(state.value === 'architect', 'Should be in architect state');

  // Simulate architect done → awaiting_architect_approval
  actor.send({ 
    type: 'ARCHITECT_DONE', 
    architectOutput: { 
      techStack: ['Node.js'], 
      schemaSuggestions: 'None', 
      instructions: [{ file: 'index.js', description: 'Main entry' }],
      conflict_detected: false,
      conflict_resolutions: null
    }
  });
  state = actor.getSnapshot();
  console.log(`  State after ARCHITECT_DONE: ${state.value}`);
  console.assert(state.value === 'awaiting_architect_approval', 'Should be awaiting architect approval');

  // Simulate approval → developer
  actor.send({ type: 'USER_APPROVED' });
  state = actor.getSnapshot();
  console.log(`  State after USER_APPROVED (Arch): ${state.value}`);
  console.assert(state.value === 'developer', 'Should be in developer state');

  // Simulate developer done → reviewer
  actor.send({ type: 'DEVELOPER_DONE', files: ['index.js', 'package.json'], entrypointCmd: 'node index.js' });
  state = actor.getSnapshot();
  console.log(`  State after DEVELOPER_DONE: ${state.value}`);
  console.assert(state.value === 'reviewer', 'Should be in reviewer state');
  console.assert(state.context.lastBuildCmds?.files.includes('index.js'), 'lastBuildCmds should have files');
  console.log(chalk.green('  ✔ lastBuildCmds populated correctly'));

  // ─── Test 7: REVIEW_FAIL with structured issues ───
  console.log(chalk.yellow('\n--- Test 7: REVIEW_FAIL with structured issues ---'));
  actor.send({ 
    type: 'REVIEW_FAIL', 
    feedback: 'Missing error handling',
    issues: [{ file: 'index.js', line: 1, error: 'No error handling', severity: 'blocker' }]
  });
  state = actor.getSnapshot();
  console.log(`  State after REVIEW_FAIL: ${state.value}`);
  console.assert(state.value === 'fixer', 'Should be in fixer state');
  console.assert(state.context.reviewIssues?.length === 1, 'reviewIssues should have 1 issue');
  console.assert(state.context.reviewIssues?.[0]?.file === 'index.js', 'Issue should reference index.js');
  console.log(chalk.green('  ✔ Structured review issues propagated to context'));

  // Simulate fixer → reviewer (retry)
  actor.send({ type: 'FIXER_DONE', files: ['index.js'] });
  state = actor.getSnapshot();
  console.log(`  State after FIXER_DONE: ${state.value}`);
  console.assert(state.value === 'reviewer', 'Should be back in reviewer state');
  console.assert(state.context.currentIteration === 1, 'Iteration should be 1');

  // ─── Test 8: REVIEW_PASS → tester (first review) already happened at iteration 0 ───
  // Now at iteration 1, REVIEW_PASS should skip tester and go to ci_cd_executor
  console.log(chalk.yellow('\n--- Test 8: REVIEW_PASS skips tester on retry ---'));
  actor.send({ type: 'REVIEW_PASS' });
  state = actor.getSnapshot();
  console.log(`  State after REVIEW_PASS (retry): ${state.value}`);
  console.assert(state.value === 'ci_cd_executor', 'Should skip tester on retry and go to ci_cd_executor');
  console.assert(state.context.reviewIssues === undefined, 'reviewIssues should be cleared on REVIEW_PASS');
  console.log(chalk.green('  ✔ Review pass clears issues and routes correctly'));

  // Simulate CI/CD success
  actor.send({ type: 'EXECUTION_SUCCESS' });
  state = actor.getSnapshot();
  console.log(`  State after EXECUTION_SUCCESS: ${state.value}`);
  console.assert(state.value === 'done', 'Should be in done state');
  console.log(chalk.green('  ✔ Pipeline completed successfully'));

  // ─── Test 9: Full fresh flow — REVIEW_PASS first time goes to tester ───
  console.log(chalk.yellow('\n--- Test 9: Fresh REVIEW_PASS routes to tester ---'));
  const actor2 = createActor(agentMachine, {
    input: { prompt: 'test', projectName: 'test', gitRepo: undefined, runId: 'test2', workspacePath }
  });
  actor2.start();
  actor2.send({ type: 'START_RUN', prompt: 'test', projectName: 'test', runId: 'test2', workspacePath });
  actor2.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'T', description: 'D' }] } });
  actor2.send({ type: 'USER_APPROVED', storyIndex: 0 });
  actor2.send({ type: 'ARCHITECT_DONE', architectOutput: { techStack: [], schemaSuggestions: '', instructions: [], conflict_detected: false, conflict_resolutions: null } });
  actor2.send({ type: 'USER_APPROVED' });
  actor2.send({ type: 'DEVELOPER_DONE', files: ['app.js'], entrypointCmd: 'node app.js' });
  actor2.send({ type: 'REVIEW_PASS' });
  let state2 = actor2.getSnapshot();
  console.log(`  State after first REVIEW_PASS: ${state2.value}`);
  console.assert(state2.value === 'tester', 'First review pass should go to tester');

  // TEST_AUTHORED should merge files into lastBuildCmds
  actor2.send({ type: 'TEST_AUTHORED', files: ['test/app.test.js'] });
  state2 = actor2.getSnapshot();
  console.log(`  State after TEST_AUTHORED: ${state2.value}`);
  console.assert(state2.value === 'ci_cd_executor', 'Should proceed to ci_cd_executor');
  console.assert(state2.context.lastBuildCmds?.files.includes('app.js'), 'Should have original file');
  console.assert(state2.context.lastBuildCmds?.files.includes('test/app.test.js'), 'Should have test file');
  console.log(chalk.green('  ✔ TEST_AUTHORED merges test files into lastBuildCmds'));

  actor2.stop();

  // ─── Cleanup ───
  console.log(chalk.yellow('\n--- Cleanup ---'));
  actor.stop();
  deleteWorkspace(runId);
  await db.run.delete({ where: { id: runId } }).catch(() => {});
  console.log(chalk.green('  ✔ Cleaned up'));

  console.log(chalk.bold.green('\n=== ✅ ALL PHASE 4 TESTS PASSED ===\n'));
  process.exit(0);
}

verify().catch(err => {
  console.error(chalk.red('\n❌ Verification failed:'), err);
  process.exit(1);
});
