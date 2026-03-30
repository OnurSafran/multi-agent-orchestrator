import { describe, it, expect } from 'vitest';

/**
 * Tests the DiffViewer's git diff parser logic.
 * This is the same parseGitDiff function used in ui/src/components/DiffViewer.tsx.
 * We duplicate it here as a pure function test to validate parsing without React.
 */

interface FileDiff {
  filepath: string;
  oldContent: string;
  newContent: string;
}

function parseGitDiff(rawDiff: string): FileDiff[] {
  const files: FileDiff[] = [];
  const diffBlocks = rawDiff.split(/^diff --git /m).filter(Boolean);

  for (const block of diffBlocks) {
    const lines = block.split('\n');
    const headerMatch = lines[0]?.match(/a\/(.+?)\s+b\/(.+)/);
    const filepath = headerMatch?.[2] || headerMatch?.[1] || 'unknown';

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
      } else if (line.startsWith(' ')) {
        oldLines.push(line.slice(1));
        newLines.push(line.slice(1));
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

describe('parseGitDiff (DiffViewer parser)', () => {
  it('should parse a single-file diff into old and new content', () => {
    const rawDiff = `diff --git a/src/index.ts b/src/index.ts
index abc123..def456 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,3 +1,3 @@
 const a = 1;
-const b = 2;
+const b = 3;
 const c = 4;
`;

    const result = parseGitDiff(rawDiff);

    expect(result).toHaveLength(1);
    expect(result[0]!.filepath).toBe('src/index.ts');
    expect(result[0]!.oldContent).toContain('const b = 2;');
    expect(result[0]!.newContent).toContain('const b = 3;');
    // Context lines should be in both
    expect(result[0]!.oldContent).toContain('const a = 1;');
    expect(result[0]!.newContent).toContain('const a = 1;');
  });

  it('should parse multi-file diffs', () => {
    const rawDiff = `diff --git a/file1.ts b/file1.ts
--- a/file1.ts
+++ b/file1.ts
@@ -1 +1 @@
-old1
+new1
diff --git a/file2.ts b/file2.ts
--- a/file2.ts
+++ b/file2.ts
@@ -1 +1 @@
-old2
+new2
`;

    const result = parseGitDiff(rawDiff);

    expect(result).toHaveLength(2);
    expect(result[0]!.filepath).toBe('file1.ts');
    expect(result[1]!.filepath).toBe('file2.ts');
    expect(result[0]!.oldContent).toBe('old1');
    expect(result[0]!.newContent).toBe('new1');
    expect(result[1]!.oldContent).toBe('old2');
    expect(result[1]!.newContent).toBe('new2');
  });

  it('should handle new file (all additions)', () => {
    const rawDiff = `diff --git a/new-file.ts b/new-file.ts
new file mode 100644
--- /dev/null
+++ b/new-file.ts
@@ -0,0 +1,3 @@
+line1
+line2
+line3
`;

    const result = parseGitDiff(rawDiff);

    expect(result).toHaveLength(1);
    expect(result[0]!.filepath).toBe('new-file.ts');
    expect(result[0]!.oldContent).toBe('');
    expect(result[0]!.newContent).toBe('line1\nline2\nline3');
  });

  it('should handle deleted file (all removals)', () => {
    const rawDiff = `diff --git a/old-file.ts b/old-file.ts
deleted file mode 100644
--- a/old-file.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-line1
-line2
`;

    const result = parseGitDiff(rawDiff);

    expect(result).toHaveLength(1);
    expect(result[0]!.filepath).toBe('old-file.ts');
    expect(result[0]!.oldContent).toBe('line1\nline2');
    expect(result[0]!.newContent).toBe('');
  });

  it('should return empty array for empty diff', () => {
    expect(parseGitDiff('')).toEqual([]);
  });

  it('should handle diff with multiple hunks in same file', () => {
    const rawDiff = `diff --git a/multi.ts b/multi.ts
--- a/multi.ts
+++ b/multi.ts
@@ -1,3 +1,3 @@
 top
-oldMiddle
+newMiddle
 bottom
@@ -10,3 +10,3 @@
 keep
-oldEnd
+newEnd
 finish
`;

    const result = parseGitDiff(rawDiff);

    expect(result).toHaveLength(1);
    expect(result[0]!.oldContent).toContain('oldMiddle');
    expect(result[0]!.oldContent).toContain('oldEnd');
    expect(result[0]!.newContent).toContain('newMiddle');
    expect(result[0]!.newContent).toContain('newEnd');
  });
});
