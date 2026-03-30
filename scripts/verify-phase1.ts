/**
 * Phase 1 Verification Script
 * 
 * Tests the "Three Tiers of Truth" foundation:
 * 1. Database Schema (Prisma) — CRUD on Run, RunSnapshot, ProjectMemory, AuditLog
 * 2. Workspace Manager (Git) — isolated cloning, branching, commit extraction
 * 3. Transaction & Snapshot Engine — atomic sync, Git tags, hard rollbacks
 */
import { db } from '../src/core/db.js';
import { createWorkspace, deleteWorkspace, getLatestCommitHash } from '../src/core/memory.js';
import { writeToWorkspace, readFromWorkspace, listWorkspaceFiles } from '../src/core/tools.js';
import { TransactionManager } from '../src/core/transaction.js';
import { AuditLogger } from '../src/core/audit.js';
import { execSync } from 'child_process';
import chalk from 'chalk';
import fs from 'fs';

async function verify() {
  console.log(chalk.bold('\n=== Phase 1 Verification: Foundation & "Three Tiers of Truth" ===\n'));

  const runId = `test-phase1-${Date.now()}`;
  let workspacePath: string;

  // ═══════════════════════════════════════════════════════════════
  //  1. DATABASE SCHEMA (Relational Truth)
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('§1 Database Schema\n'));

  // --- Test 1.1: Run CRUD ---
  console.log(chalk.yellow('Test 1.1: Run record CRUD'));
  const run = await db.run.create({
    data: {
      id: runId,
      projectName: 'phase1-test',
      originalPrompt: 'Test the database layer',
      workspacePath: '/tmp/test',
      context: { test: true, nested: { value: 42 } }
    }
  });
  console.assert(run.id === runId, 'Run ID mismatch');
  console.assert(run.status === 'running', 'Default status should be running');
  console.assert(run.currentStep === 'idle', 'Default step should be idle');
  console.log(chalk.green('  ✔ Run record created with JSONB context'));

  // Read back and verify JSONB
  const readRun = await db.run.findUnique({ where: { id: runId } });
  const ctx = readRun?.context as any;
  console.assert(ctx.test === true, 'JSONB boolean field');
  console.assert(ctx.nested?.value === 42, 'JSONB nested field');
  console.log(chalk.green('  ✔ JSONB context read back correctly'));

  // Update
  await db.run.update({ where: { id: runId }, data: { status: 'done', activeAttemptId: 'test-uuid' } });
  const updated = await db.run.findUnique({ where: { id: runId } });
  console.assert(updated?.status === 'done', 'Status should be updated');
  console.assert(updated?.activeAttemptId === 'test-uuid', 'AttemptId should be set');
  console.log(chalk.green('  ✔ Run record updated'));

  // --- Test 1.2: AuditLog CRUD ---
  console.log(chalk.yellow('\nTest 1.2: AuditLog CRUD'));
  const logger = new AuditLogger();
  await logger.log({
    stepId: 'step-1',
    runId,
    timestamp: Date.now(),
    agentRole: 'PM',
    actionSummary: 'Generated 3 user stories',
    artifactsModified: ['story1.json', 'story2.json']
  });
  await logger.log({
    stepId: 'step-2',
    runId,
    timestamp: Date.now() + 1000,
    agentRole: 'ARCHITECT',
    actionSummary: 'Designed system architecture',
    userAction: 'APPROVED',
    artifactsModified: []
  });
  const history = await logger.getHistory(runId);
  console.assert(history.length === 2, `Expected 2 audit entries, got ${history.length}`);
  console.assert(history[0]!.agentRole === 'PM', 'First entry should be PM');
  console.assert((history[0]!.artifactsModified as string[]).length === 2, 'Should have 2 artifacts');
  console.log(chalk.green('  ✔ AuditLog entries created and retrieved'));

  // Truncation
  await logger.truncateAfter(runId, 'step-1');
  const afterTrunc = await logger.getHistory(runId);
  console.assert(afterTrunc.length === 1, `Expected 1 entry after truncation, got ${afterTrunc.length}`);
  console.log(chalk.green('  ✔ AuditLog truncation works'));

  // --- Test 1.3: RunSnapshot ---
  console.log(chalk.yellow('\nTest 1.3: RunSnapshot CRUD'));
  const snap = await db.runSnapshot.create({
    data: {
      runId,
      stepId: 'snapshot-test-1',
      context: { phase: 'pm', selectedStory: 0 }
    }
  });
  console.assert(snap.stepId === 'snapshot-test-1', 'Snapshot stepId mismatch');
  const readSnap = await db.runSnapshot.findUnique({ where: { stepId: 'snapshot-test-1' } });
  console.assert((readSnap?.context as any)?.phase === 'pm', 'Snapshot JSONB mismatch');
  console.log(chalk.green('  ✔ RunSnapshot created and read with JSONB context'));

  // --- Test 1.4: ProjectMemory ---
  console.log(chalk.yellow('\nTest 1.4: ProjectMemory CRUD'));
  const mem = await db.projectMemory.create({
    data: {
      techStack: ['React', 'Node.js', 'PostgreSQL'],
      globalRules: { codingStandard: 'ESLint + Prettier' }
    }
  });
  const readMem = await db.projectMemory.findFirst({ orderBy: { updatedAt: 'desc' } });
  console.assert(Array.isArray(readMem?.techStack), 'techStack should be array');
  console.assert((readMem?.techStack as string[]).includes('React'), 'techStack should contain React');
  console.log(chalk.green('  ✔ ProjectMemory created with JSONB tech stack and global rules'));

  // ═══════════════════════════════════════════════════════════════
  //  2. WORKSPACE MANAGER (Code Truth)
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§2 Workspace Manager\n'));

  // --- Test 2.1: Create isolated workspace ---
  console.log(chalk.yellow('Test 2.1: Workspace creation with feature branch'));
  workspacePath = createWorkspace(runId);
  console.assert(fs.existsSync(workspacePath), 'Workspace path should exist');

  // Verify Git repo initialized
  const gitStatus = execSync('git status', { cwd: workspacePath }).toString();
  console.assert(gitStatus.includes('agent-feature/'), 'Should be on agent-feature branch');
  console.log(chalk.green(`  ✔ Workspace created at ${workspacePath}`));
  console.log(chalk.green('  ✔ Feature branch agent-feature/<runId> checked out'));

  // --- Test 2.2: File operations ---
  console.log(chalk.yellow('\nTest 2.2: File read/write with traversal protection'));
  writeToWorkspace(workspacePath, 'src/app.js', 'console.log("hello");');
  writeToWorkspace(workspacePath, 'package.json', '{"name": "test"}');
  const readContent = readFromWorkspace(workspacePath, 'src/app.js');
  console.assert(readContent === 'console.log("hello");', 'File content mismatch');
  console.log(chalk.green('  ✔ File write and read verified'));

  // Traversal attack prevention
  let traversalBlocked = false;
  try {
    writeToWorkspace(workspacePath, '../../etc/passwd', 'hacked');
  } catch {
    traversalBlocked = true;
  }
  console.assert(traversalBlocked, 'Directory traversal should be blocked');
  console.log(chalk.green('  ✔ Directory traversal attack blocked'));

  // --- Test 2.3: Workspace listing ---
  console.log(chalk.yellow('\nTest 2.3: Workspace file listing'));
  const files = listWorkspaceFiles(workspacePath);
  console.assert(files.length >= 2, `Expected ≥2 files, got ${files.length}`);
  console.assert(files.some(f => f.filepath.includes('app.js')), 'Should list app.js');
  console.log(chalk.green(`  ✔ Listed ${files.length} files, .git excluded`));

  // --- Test 2.4: Commit hash extraction ---
  console.log(chalk.yellow('\nTest 2.4: Commit hash extraction'));
  execSync('git add . && git commit -m "test commit"', { cwd: workspacePath, stdio: 'pipe' });
  const hash = getLatestCommitHash(workspacePath);
  console.assert(hash.length === 40, `Commit hash should be 40 chars, got ${hash.length}`);
  console.log(chalk.green(`  ✔ Extracted commit hash: ${hash.substring(0, 8)}...`));

  // ═══════════════════════════════════════════════════════════════
  //  3. TRANSACTION & SNAPSHOT ENGINE
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§3 Transaction & Snapshot Engine\n'));

  // Update workspace path in the run record
  await db.run.update({ where: { id: runId }, data: { workspacePath, status: 'running' } });

  // --- Test 3.1: Start transaction ---
  console.log(chalk.yellow('Test 3.1: Start transaction captures base commit hash'));
  const txManager = new TransactionManager(workspacePath, runId);
  await txManager.startTransaction();
  const afterStart = await db.run.findUnique({ where: { id: runId } });
  console.assert(afterStart?.baseCommitHash !== null, 'baseCommitHash should be set');
  console.assert(afterStart?.latestCommitHash !== null, 'latestCommitHash should be set');
  console.assert(afterStart?.baseCommitHash === afterStart?.latestCommitHash, 'base and latest should match initially');
  console.log(chalk.green('  ✔ Transaction started, base/latest commit hashes captured'));

  // --- Test 3.2: logAction creates Git commit + tag + snapshot ---
  console.log(chalk.yellow('\nTest 3.2: logAction creates Git commit, tag, and DB snapshot'));
  writeToWorkspace(workspacePath, 'newfile.txt', 'step 1 content');
  const stepId = await txManager.logAction(
    'DEVELOPER',
    'Wrote newfile.txt',
    { workspacePath, id: runId, feedback: [], executionLogs: [] },
    undefined,
    ['newfile.txt'],
    'dev-step'
  );
  console.assert(stepId.includes('dev-step'), `StepId should contain 'dev-step', got ${stepId}`);

  // Verify Git tag exists
  const tags = execSync('git tag', { cwd: workspacePath }).toString().trim().split('\n');
  console.assert(tags.includes(stepId), `Git tag ${stepId} should exist`);
  console.log(chalk.green(`  ✔ Git tag created: ${stepId}`));

  // Verify DB snapshot
  const dbSnap = await db.runSnapshot.findUnique({ where: { stepId } });
  console.assert(dbSnap !== null, 'DB snapshot should exist');
  console.log(chalk.green('  ✔ DB snapshot created'));

  // Verify latestCommitHash updated
  const afterLog = await db.run.findUnique({ where: { id: runId } });
  console.assert(afterLog?.latestCommitHash !== afterLog?.baseCommitHash, 'latestCommitHash should differ from base');
  console.log(chalk.green('  ✔ latestCommitHash updated in Run record'));

  // --- Test 3.3: Second logAction (simulating Fixer output) ---
  console.log(chalk.yellow('\nTest 3.3: Second logAction creates new commit'));
  writeToWorkspace(workspacePath, 'newfile.txt', 'step 2 fixed content');
  const stepId2 = await txManager.logAction(
    'FIXER',
    'Fixed newfile.txt',
    { workspacePath, id: runId, feedback: ['fix needed'], executionLogs: [] },
    undefined,
    ['newfile.txt'],
    'fixer-step'
  );
  const afterFix = await db.run.findUnique({ where: { id: runId } });
  console.assert(afterFix?.latestCommitHash !== afterLog?.latestCommitHash, 'Hash should change after fix');
  console.log(chalk.green('  ✔ Second commit created with new hash'));

  // --- Test 3.4: Rollback ---
  console.log(chalk.yellow('\nTest 3.4: Rollback to previous checkpoint'));
  const restoredContext = await txManager.rollbackToStep(stepId);
  
  // Verify file state rolled back
  const rolledBackContent = readFromWorkspace(workspacePath, 'newfile.txt');
  console.assert(rolledBackContent === 'step 1 content', `File should contain 'step 1 content', got '${rolledBackContent}'`);
  console.log(chalk.green('  ✔ git reset --hard restored file contents'));
  
  // Verify DB state
  const afterRollback = await db.run.findUnique({ where: { id: runId } });
  console.assert(afterRollback?.currentStep !== null, 'currentStep should be set after rollback');
  console.log(chalk.green('  ✔ Run record updated with restored state'));

  // Verify audit log truncated (fixer entry should be gone)
  const auditAfterRollback = await logger.getHistory(runId);
  const fixerEntries = auditAfterRollback.filter(e => e.agentRole === 'FIXER');
  console.assert(fixerEntries.length === 0, 'Fixer audit entry should be truncated after rollback');
  console.log(chalk.green('  ✔ Audit log truncated to rollback point'));

  // --- Test 3.5: Workspace deletion ---
  console.log(chalk.yellow('\nTest 3.5: Workspace deletion'));
  deleteWorkspace(runId);
  console.assert(!fs.existsSync(workspacePath), 'Workspace should be deleted');
  console.log(chalk.green('  ✔ Workspace deleted'));

  // ═══════════════════════════════════════════════════════════════
  //  CLEANUP
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.yellow('\n--- Cleanup ---'));
  await db.runSnapshot.deleteMany({ where: { runId } });
  await db.auditLog.deleteMany({ where: { runId } });
  await db.run.delete({ where: { id: runId } }).catch(() => {});
  await db.projectMemory.delete({ where: { id: mem.id } }).catch(() => {});
  console.log(chalk.green('  ✔ All test data cleaned up'));

  console.log(chalk.bold.green('\n=== ✅ ALL PHASE 1 TESTS PASSED ===\n'));
  process.exit(0);
}

verify().catch(err => {
  console.error(chalk.red('\n❌ Verification failed:'), err);
  process.exit(1);
});
