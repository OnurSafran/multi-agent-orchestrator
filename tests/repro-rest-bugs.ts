import { listWorkspaceFilesAtStep, readWorkspaceFileAtStep, getGitDiff } from '../src/core/tools.js';
import fs from 'node:fs';
import path from 'path';
import { execSync } from 'child_process';

const TEST_WORKSPACE = path.join(process.cwd(), 'workspaces', 'test-repro');

// Setup test workspace
if (fs.existsSync(TEST_WORKSPACE)) fs.rmSync(TEST_WORKSPACE, { recursive: true });
fs.mkdirSync(TEST_WORKSPACE, { recursive: true });

try {
  process.chdir(TEST_WORKSPACE);
  execSync('git init');
  execSync('git config user.email "test@example.com"');
  execSync('git config user.name "Test User"');
  fs.writeFileSync('file1.txt', 'hello');
  execSync('git add .');
  execSync('git commit -m "initial"');
  execSync('git tag v1');

  console.log('--- Checking Command Injection in listWorkspaceFilesAtStep ---');
  // Malicious stepId: "v1; touch exploit_fixed.txt"
  try {
    listWorkspaceFilesAtStep(TEST_WORKSPACE, 'v1; touch exploit_fixed.txt');
  } catch (e) {
    // Expected to fail because the tag is invalid
  }
  if (fs.existsSync(path.join(TEST_WORKSPACE, 'exploit_fixed.txt'))) {
    console.error('❌ VULNERABILITY STILL EXISTS: Command injection successful in listWorkspaceFilesAtStep!');
  } else {
    console.log('✅ FIXED: No exploit_fixed.txt found (Command injection blocked)');
  }

  console.log('\n--- Checking Command Injection in readWorkspaceFileAtStep ---');
  // Malicious stepId: "v1; touch exploit2_fixed.txt"
  try {
    readWorkspaceFileAtStep(TEST_WORKSPACE, 'v1; touch exploit2_fixed.txt', 'file1.txt');
  } catch (e) {
    // Expected to fail
  }
  if (fs.existsSync(path.join(TEST_WORKSPACE, 'exploit2_fixed.txt'))) {
    console.error('❌ VULNERABILITY STILL EXISTS: Command injection successful in readWorkspaceFileAtStep (stepId)!');
  } else {
    console.log('✅ FIXED: No exploit2_fixed.txt found (Command injection blocked)');
  }

  console.log('\n--- Checking Command Injection in readWorkspaceFileAtStep (filepath) ---');
  // Malicious filepath: 'file1.txt"; touch exploit3_fixed.txt; echo "'
  try {
    readWorkspaceFileAtStep(TEST_WORKSPACE, 'v1', 'file1.txt"; touch exploit3_fixed.txt; echo "');
  } catch (e) {
    // Expected to fail
  }
  if (fs.existsSync(path.join(TEST_WORKSPACE, 'exploit3_fixed.txt'))) {
    console.error('❌ VULNERABILITY STILL EXISTS: Command injection successful in readWorkspaceFileAtStep (filepath)!');
  } else {
    console.log('✅ FIXED: No exploit3_fixed.txt found (Command injection blocked)');
  }
  console.log('\n--- Checking Null Byte Injection in readWorkspaceFileAtStep ---');
  // Malicious filepath with null byte: 'safe.txt\0/etc/passwd'
  try {
    readWorkspaceFileAtStep(TEST_WORKSPACE, 'v1', 'safe.txt\x00/etc/passwd');
    console.error('❌ VULNERABILITY STILL EXISTS: Null byte injection successful!');
  } catch (e: any) {
    if (e.message.includes('Invalid filepath')) {
      console.log('✅ FIXED: Null byte injection blocked with "Invalid filepath"');
    } else {
      console.error('❌ ISSUE: Unexpected error for null byte injection:', e.message);
    }
  }

  console.log('\n--- Checking Empty Repo Case in getGitDiff ---');
  const EMPTY_WORKSPACE = path.join(process.cwd(), 'workspaces', 'empty-repo-repro');
  if (fs.existsSync(EMPTY_WORKSPACE)) fs.rmSync(EMPTY_WORKSPACE, { recursive: true });
  fs.mkdirSync(EMPTY_WORKSPACE, { recursive: true });
  execSync('git init', { cwd: EMPTY_WORKSPACE });
  const diffResult = getGitDiff(EMPTY_WORKSPACE);
  console.log('Diff result for empty repo:', diffResult);
  if (diffResult.includes('no commits yet') || diffResult.includes('No commits found')) {
      console.log('✅ FIXED: Empty repo handled gracefully');
  } else {
      console.error('❌ ISSUE: Empty repo not handled correctly');
  }

} finally {
  process.chdir(path.join(TEST_WORKSPACE, '..', '..'));
  // fs.rmSync(TEST_WORKSPACE, { recursive: true });
}
