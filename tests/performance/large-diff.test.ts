import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getGitDiff } from '../../src/core/tools.js';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

describe('Performance: Large Git Diff', () => {
  const runId = 'perf-test-diff-suite';
  const workspacePath = path.resolve('./workspaces', runId);

  beforeEach(() => {
    if (!fs.existsSync('./workspaces')) fs.mkdirSync('./workspaces');
    if (fs.existsSync(workspacePath)) {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
    execSync(`git init ${workspacePath}`);
    execSync(`git config user.email "perf@test.com"`, { cwd: workspacePath });
    execSync(`git config user.name "perf-test"`, { cwd: workspacePath });
  });

  afterEach(() => {
    if (fs.existsSync(workspacePath)) {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it('should handle a diff with 30 modified files and 15,000+ lines efficiently', { timeout: 10000 }, () => {
    // 1. Initial Commit
    for (let i = 0; i < 50; i++) {
      fs.writeFileSync(path.join(workspacePath, `file_${i}.ts`), '// initial\n'.repeat(10));
    }
    execSync('git add .', { cwd: workspacePath });
    execSync('git commit -m "initial"', { cwd: workspacePath });

    // 2. Large modification (30 files, 500 lines each = 15,000 lines)
    for (let i = 0; i < 30; i++) {
      fs.writeFileSync(path.join(workspacePath, `file_${i}.ts`), '// modified\n'.repeat(500));
    }
    // We don't commit yet, getGitDiff handles uncommitted changes relative to first commit or HEAD
    // Actually getGitDiff in tools.ts compares first commit to HEAD. 
    // So we need to commit to see it in getGitDiff.
    execSync('git add .', { cwd: workspacePath });
    execSync('git commit -m "large change"', { cwd: workspacePath });

    const start = performance.now();
    const diff = getGitDiff(workspacePath);
    const end = performance.now();
    const duration = end - start;

    console.log(`[Large Diff Test] Size: ${(diff.length / 1024).toFixed(2)} KB, Duration: ${duration.toFixed(2)}ms`);

    expect(diff.length).toBeGreaterThan(100 * 1024); // > 100KB
    expect(duration).toBeLessThan(500); // Should be well under 500ms even on slower CI
  });

  it('should not exceed 5MB maxBuffer for extremely large diffs', { timeout: 20000 }, () => {
     // Generate a truly massive diff
     const massiveFile = path.join(workspacePath, 'massive.ts');
     fs.writeFileSync(massiveFile, '// base\n');
     execSync('git add .', { cwd: workspacePath });
     execSync('git commit -m "base"', { cwd: workspacePath });

     // 4MB of text
     const largeContent = 'A'.repeat(1024 * 1024 * 4); 
     fs.writeFileSync(massiveFile, largeContent);
     execSync('git add .', { cwd: workspacePath });
     execSync('git commit -m "massive"', { cwd: workspacePath });

     const start = performance.now();
     const diff = getGitDiff(workspacePath);
     const end = performance.now();

     console.log(`[Massive Diff Test] Size: ${(diff.length / 1024 / 1024).toFixed(2)} MB, Duration: ${(end - start).toFixed(2)}ms`);
     
     expect(diff.length).toBeGreaterThan(4 * 1024 * 1024);
  });
});
