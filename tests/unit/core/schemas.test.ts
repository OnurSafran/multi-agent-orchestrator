import { describe, it, expect } from 'vitest';
import { 
  PmOutputSchema, 
  ArchitectOutputSchema, 
  BuilderOutputSchema, 
  ReviewerOutputSchema, 
  CiCdResultSchema 
} from '@/core/schemas.js';

describe('Zod Schemas', () => {
  describe('PmOutputSchema', () => {
    it('should validate 3 stories', () => {
      const valid = {
        stories: [
          { id: '1', title: 'T1', description: 'D1' },
          { id: '2', title: 'T2', description: 'D2' },
          { id: '3', title: 'T3', description: 'D3' }
        ]
      };
      const result = PmOutputSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });

    it('should reject missing story fields', () => {
      const invalid = { stories: [{ id: '1', title: 'T1' }] };
      const result = PmOutputSchema.safeParse(invalid);
      expect(result.success).toBe(false);
    });
  });

  describe('ArchitectOutputSchema', () => {
    it('should validate valid architect output', () => {
      const valid = {
        techStack: ['Node.js', 'Prisma'],
        schemaSuggestions: 'Use Run table',
        instructions: [{ file: 'schema.prisma', description: 'Add Run model' }],
        conflict_detected: false,
        conflict_resolutions: null
      };
      const result = ArchitectOutputSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });

    it('should require conflict_resolutions if conflict_detected is true (logical check usually in agent, but schema should allow null)', () => {
      const validWithConflict = {
        techStack: ['Node.js'],
        schemaSuggestions: '',
        instructions: [],
        conflict_detected: true,
        conflict_resolutions: ['Path A', 'Path B']
      };
      expect(ArchitectOutputSchema.safeParse(validWithConflict).success).toBe(true);
    });
  });

  describe('BuilderOutputSchema', () => {
    it('should validate valid builder (developer) output', () => {
      const valid = {
        files: [{ filepath: 'index.js', content: 'console.log(1)' }],
        entrypointCmd: 'node index.js',
        installCmd: 'npm install'
      };
      const result = BuilderOutputSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });

    it('should allow null entrypoint and install commands', () => {
      const valid = {
        files: [{ filepath: 'index.html', content: '<h1>Hi</h1>' }],
        entrypointCmd: null,
        installCmd: null
      };
      expect(BuilderOutputSchema.safeParse(valid).success).toBe(true);
    });
  });

  describe('ReviewerOutputSchema', () => {
    it('should validate valid reviewer output', () => {
      const valid = {
        valid: false,
        feedback: 'Issues found',
        issues: [{ file: 'app.js', line: 10, error: 'Syntax error', severity: 'blocker' }],
        score: 4
      };
      const result = ReviewerOutputSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });

    it('should reject invalid severity', () => {
      const invalid = {
        valid: false,
        feedback: 'err',
        issues: [{ file: 'a.js', error: 'e', severity: 'critical' as any }],
        score: 1
      };
      expect(ReviewerOutputSchema.safeParse(invalid).success).toBe(false);
    });
  });

  describe('CiCdResultSchema', () => {
    it('should validate valid CI/CD result', () => {
      const valid = {
        agent: 'ci_cd_executor' as const,
        exit_code: 0,
        status: 'pass' as const,
        stdout: 'Tests passed',
        stderr: ''
      };
      const result = CiCdResultSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });

    it('should reject missing agent field', () => {
      const invalid = { exit_code: 0, status: 'pass' as const, stdout: '', stderr: '' };
      expect(CiCdResultSchema.safeParse(invalid).success).toBe(false);
    });
  });
});
