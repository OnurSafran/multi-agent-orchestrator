import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as tools from '@/core/tools.js';
import fs from 'node:fs';
import { execSync, spawnSync } from 'node:child_process';
import path from 'node:path';

// Mock node:fs
vi.mock('node:fs', () => ({
  default: {
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    readFileSync: vi.fn(),
    readdirSync: vi.fn(),
    statSync: vi.fn(),
    existsSync: vi.fn(),
  }
}));

// Mock node:child_process
vi.mock('node:child_process', () => ({
  execSync: vi.fn(),
  spawnSync: vi.fn(),
}));

describe('core/tools', () => {
  const workspacePath = '/tmp/test-workspace';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('writeToWorkspace', () => {
    it('should write file to workspace', () => {
      tools.writeToWorkspace(workspacePath, 'test.txt', 'hello world');
      expect(fs.mkdirSync).toHaveBeenCalledWith(path.join(workspacePath), { recursive: true });
      expect(fs.writeFileSync).toHaveBeenCalledWith(path.join(workspacePath, 'test.txt'), 'hello world', 'utf8');
    });

    it('should throw error for invalid path attempting to escape workspace', () => {
      expect(() => {
        tools.writeToWorkspace(workspacePath, '../escape.txt', 'content');
      }).toThrow('Invalid filepath');
    });
  });

  describe('readFromWorkspace', () => {
    it('should read file from workspace', () => {
      (fs.existsSync as any).mockReturnValue(true);
      (fs.readFileSync as any).mockReturnValue('file content');
      const content = tools.readFromWorkspace(workspacePath, 'test.txt');
      expect(content).toBe('file content');
    });

    it('should return empty string if file does not exist', () => {
      (fs.existsSync as any).mockReturnValue(false);
      const content = tools.readFromWorkspace(workspacePath, 'nonexistent.txt');
      expect(content).toBe('');
    });
  });

  describe('listWorkspaceFiles', () => {
    it('should walk directory and return file list', () => {
      (fs.existsSync as any).mockReturnValue(true);
      (fs.readdirSync as any).mockReturnValueOnce(['file1.ts', 'subdir']).mockReturnValueOnce(['file2.ts']);
      (fs.statSync as any).mockImplementation((p: string) => ({
        isDirectory: () => p.endsWith('subdir'),
        isFile: () => !p.endsWith('subdir'),
        size: 100
      }));
      (fs.readFileSync as any).mockReturnValue('content');

      // Mock git diff to return empty
      (execSync as any).mockReturnValue(Buffer.from(''));

      const files = tools.listWorkspaceFiles(workspacePath);
      expect(files).toEqual([
        { filepath: 'file1.ts', content: 'content' },
        { filepath: 'subdir/file2.ts', content: 'content' }
      ]);
    });

    it('should skip binary files', () => {
        (fs.existsSync as any).mockReturnValue(true);
        (fs.readdirSync as any).mockReturnValue(['image.png']);
        (fs.statSync as any).mockReturnValue({ isDirectory: () => false, isFile: () => true, size: 100 });
        (execSync as any).mockReturnValue(Buffer.from(''));

        const files = tools.listWorkspaceFiles(workspacePath);
        expect(files).toHaveLength(0);
    });
  });

  describe('getSpecificFilesContext', () => {
    it('should return context for specific files', () => {
      (fs.existsSync as any).mockReturnValue(true);
      (fs.readdirSync as any).mockReturnValue(['index.ts']);
      (fs.statSync as any).mockReturnValue({ isDirectory: () => false, isFile: () => true, size: 100 });
      (fs.readFileSync as any).mockReturnValue('index content');
      (execSync as any).mockReturnValue(Buffer.from(''));

      const context = tools.getSpecificFilesContext(workspacePath, ['index.ts']);
      expect(context).toContain('Current Workspace Structure:');
      expect(context).toContain('- index.ts');
      expect(context).toContain('--- File: index.ts ---');
      expect(context).toContain('index content');
    });
  });

  describe('git functions', () => {
    it('getGitDiff should return git diff output', () => {
      (execSync as any).mockImplementation((cmd: string) => {
          if (cmd.includes('rev-list')) return Buffer.from('hash1\n');
          if (cmd.includes('diff hash1..HEAD')) return Buffer.from('diff data');
          return Buffer.from('');
      });

      const diff = tools.getGitDiff(workspacePath);
      expect(diff).toBe('diff data');
    });

    it('listWorkspaceFilesAtStep should return files from git tree', () => {
      (spawnSync as any).mockReturnValue({
          status: 0,
          stdout: Buffer.from('src/app.ts\npackage.json')
      });

      const files = tools.listWorkspaceFilesAtStep(workspacePath, 'step-hash');
      expect(files).toEqual(['src/app.ts', 'package.json']);
    });
  });
});
