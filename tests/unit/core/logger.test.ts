import { describe, it, expect } from 'vitest';
import { sanitizeContent, sanitizeObject } from '../../../src/core/logger.js';

describe('Logger Sanitization', () => {
  describe('sanitizeContent', () => {
    it('should redact markdown code blocks', () => {
      const content = 'Check this code:\n\`\`\`typescript\nconst x = 1;\n\`\`\`\nDone.';
      const sanitized = sanitizeContent(content);
      expect(sanitized).toContain('Check this code:');
      expect(sanitized).toContain('[CODE BLOCK REDACTED]');
      expect(sanitized).not.toContain('const x = 1;');
    });

    it('should redact multiple code blocks', () => {
      const content = '\`\`\`js\nfoo();\n\`\`\` and \`\`\`css\nbody { color: red; }\n\`\`\`';
      const sanitized = sanitizeContent(content);
      expect(sanitized.match(/\[CODE BLOCK REDACTED\]/g)?.length).toBe(2);
      expect(sanitized).not.toContain('foo()');
      expect(sanitized).not.toContain('body {');
    });

    it('should redact git diff blocks', () => {
      const content = '## Code Changes\n\`\`\`diff\n- old\n+ new\n\`\`\`';
      const sanitized = sanitizeContent(content);
      expect(sanitized).toContain('[CODE BLOCK REDACTED]');
      expect(sanitized).not.toContain('+ new');
    });

    it('should redact file markers from getWorkspaceContext', () => {
      const content = 'File Contents:\n\n--- File: src/main.ts ---\nimport x from "y";\n\n--- File: src/utils.ts ---\nexport const a = 1;';
      const sanitized = sanitizeContent(content);
      expect(sanitized).toContain('--- File: src/main.ts ---');
      expect(sanitized).toContain('[FILE CONTENT REDACTED]');
      expect(sanitized).not.toContain('import x from');
      expect(sanitized).not.toContain('export const a');
    });
  });

  describe('sanitizeObject', () => {
    it('should redact "content" field in BuilderOutput-like objects', () => {
      const obj = {
        files: [
          { filepath: 'index.ts', content: 'import foo from "bar";' }
        ]
      };
      const sanitized = sanitizeObject(obj);
      expect(sanitized.files[0].content).toBe('[CODE CONTENT REDACTED]');
      expect(sanitized.files[0].filepath).toBe('index.ts');
    });

    it('should redact "stdout" and "stderr" in CiCdResult-like objects', () => {
      const obj = {
        agent: 'ci_cd_executor',
        stdout: 'long output with code',
        stderr: 'error log'
      };
      const sanitized = sanitizeObject(obj);
      expect(sanitized.stdout).toBe('[STDOUT REDACTED]');
      expect(sanitized.stderr).toBe('[STDERR REDACTED]');
    });

    it('should handle nested objects and arrays', () => {
      const obj = {
        nested: {
          files: [{ content: 'secret' }]
        },
        list: [
          { stdout: 'bad' }
        ]
      };
      const sanitized = sanitizeObject(obj);
      expect(sanitized.nested.files[0].content).toBe('[CODE CONTENT REDACTED]');
      expect(sanitized.list[0].stdout).toBe('[STDOUT REDACTED]');
    });
  });
});
