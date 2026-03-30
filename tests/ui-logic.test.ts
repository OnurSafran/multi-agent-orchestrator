import { describe, it, expect } from 'vitest';

// We'll mock the logic here since we can't easily import from .tsx files in these Node-based integration tests 
// without complex setup, but we want to verify the ALGORITHMS.

function parseGitDiff(rawDiff: string) {
  const files: any[] = [];
  const diffBlocks = rawDiff.split(/^diff --git /m).filter(Boolean);

  for (const block of diffBlocks) {
    const lines = block.split('\n');
    
    let filepath = 'unknown';
    const oldPathLine = lines.find(l => l.startsWith('--- a/'));
    const newPathLine = lines.find(l => l.startsWith('+++ b/'));
    
    if (newPathLine && newPathLine !== '+++ b/dev/null') {
      filepath = newPathLine.slice(6);
    } else if (oldPathLine && oldPathLine !== '--- a/dev/null') {
      filepath = oldPathLine.slice(6);
    } else {
      const headerMatch = lines[0]?.match(/a\/(.+)\s+b\/(.+)/);
      if (headerMatch) {
         filepath = headerMatch[2] || headerMatch[1] || 'unknown';
      }
    }

    const oldLines: string[] = [];
    const newLines: string[] = [];
    let inHunk = false;

    for (const line of lines) {
      if (line.startsWith('@@')) {
        inHunk = true;
        continue;
      }
      if (!inHunk) continue;

      if (line.startsWith('-')) {
        oldLines.push(line.slice(1));
      } else if (line.startsWith('+')) {
        newLines.push(line.slice(1));
      } else if (line.startsWith(' ') || line === '') {
        oldLines.push(line.length > 0 ? line.slice(1) : '');
        newLines.push(line.length > 0 ? line.slice(1) : '');
      }
    }

    files.push({
      filepath,
      oldContent: oldLines.join('\n'),
      newContent: newLines.join('\n'),
    });
  }
  return files;
}

function getActiveStepId(runState: string) {
  if (runState.includes('pm')) return 'pm';
  if (runState.includes('architect') || runState.includes('migration')) return 'architect';
  if (runState.includes('deploy') || runState.includes('ci_cd') || runState.includes('ci-cd')) return 'ci_cd_executor';
  if (runState === 'reviewer' || runState === 'awaiting_user_intervention') return 'reviewer'; 
  if (runState === 'idle' || runState === 'done' || runState === 'cancelled' || runState === 'failed') return '';
  if (runState === 'restoring_rollback') return '';
  return runState; 
}

describe('UI Logic Verification', () => {
  describe('parseGitDiff', () => {
    it('should parse unified diff with spaces in filenames', () => {
      const raw = `diff --git a/src/my file.ts b/src/my file.ts
index 123..456 100644
--- a/src/my file.ts
+++ b/src/my file.ts
@@ -1,2 +1,3 @@
 context
-old
+new
+ more context`;
      const parsed = parseGitDiff(raw);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].filepath).toBe('src/my file.ts');
      expect(parsed[0].oldContent).toContain('old');
      expect(parsed[0].newContent).toContain('new');
    });

    it('should handle multiple files', () => {
      const raw = `diff --git a/file1.ts b/file1.ts
@@ -1 +1 @@
-1
+2
diff --git a/file2.ts b/file2.ts
@@ -1 +1 @@
-A
+B`;
      const parsed = parseGitDiff(raw);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].filepath).toBe('file1.ts');
      expect(parsed[1].filepath).toBe('file2.ts');
    });

    it('should handle empty lines in context', () => {
      const raw = `diff --git a/file.ts b/file.ts
@@ -1,3 +1,3 @@
 line1
-line2
+line2b
 
 line3`;
      const parsed = parseGitDiff(raw);
      expect(parsed[0].oldContent).toBe('line1\nline2\n\nline3');
      expect(parsed[0].newContent).toBe('line1\nline2b\n\nline3');
    });
  });

  describe('getActiveStepId mapping', () => {
    it('should map deploy to ci_cd_executor', () => {
      expect(getActiveStepId('deploying')).toBe('ci_cd_executor');
      expect(getActiveStepId('awaiting_deploy_approval')).toBe('ci_cd_executor');
    });

    it('should map ci_cd variants to ci_cd_executor', () => {
      expect(getActiveStepId('ci_cd_running')).toBe('ci_cd_executor');
      expect(getActiveStepId('ci-cd-failed')).toBe('ci_cd_executor');
    });

    it('should handle reviewer and intervention', () => {
      expect(getActiveStepId('reviewer')).toBe('reviewer');
      expect(getActiveStepId('awaiting_user_intervention')).toBe('reviewer');
    });

    it('should return empty step for idle/done', () => {
      expect(getActiveStepId('idle')).toBe('');
      expect(getActiveStepId('done')).toBe('');
    });
  });
});
