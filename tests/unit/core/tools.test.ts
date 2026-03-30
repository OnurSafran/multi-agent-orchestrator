import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'path';
import { 
  writeToWorkspace, 
  readFromWorkspace, 
  listWorkspaceFiles, 
  getWorkspaceContext 
} from '@/core/tools.js';

vi.mock('fs');
vi.mock('child_process', () => ({
  execSync: vi.fn()
}));

describe('Tools Utility', () => {
  const mockWorkspace = '/tmp/mock-workspace';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('writeToWorkspace', () => {
    it('should write a file within the workspace', () => {
      const filepath = 'test.txt';
      const content = 'hello world';
      const safePath = path.resolve(mockWorkspace, filepath);

      writeToWorkspace(mockWorkspace, filepath, content);

      expect(fs.mkdirSync).toHaveBeenCalledWith(path.dirname(safePath), { recursive: true });
      expect(fs.writeFileSync).toHaveBeenCalledWith(safePath, content, 'utf8');
    });

    it('should throw error for directory traversal attempts', () => {
      expect(() => {
        writeToWorkspace(mockWorkspace, '../outside.txt', 'evil');
      }).toThrow('Invalid filepath ../outside.txt');
    });
  });

  describe('readFromWorkspace', () => {
    it('should read a file within the workspace', () => {
      const filepath = 'test.txt';
      const safePath = path.resolve(mockWorkspace, filepath);
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue('mock content');

      const result = readFromWorkspace(mockWorkspace, filepath);

      expect(result).toBe('mock content');
      expect(fs.readFileSync).toHaveBeenCalledWith(safePath, 'utf8');
    });

    it('should return empty string if file is outside workspace', () => {
      const result = readFromWorkspace(mockWorkspace, '../outside.txt');
      expect(result).toBe('');
    });

    it('should return empty string if file does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const result = readFromWorkspace(mockWorkspace, 'missing.txt');
      expect(result).toBe('');
    });
  });

  describe('listWorkspaceFiles', () => {
    it('should recursively walk workspace and return file contents', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readdirSync).mockReturnValue(['file1.ts', 'subdir'] as any);
      vi.mocked(fs.statSync).mockImplementation((p: any) => ({
        isDirectory: () => p.endsWith('subdir'),
        size: 100
      } as any));

      // Mock the second call for subdir
      vi.mocked(fs.readdirSync).mockImplementation((p: any) => {
        if (p.endsWith('subdir')) return ['file2.ts'] as any;
        return ['file1.ts', 'subdir'] as any;
      });

      vi.mocked(fs.readFileSync).mockReturnValue('content');

      const files = listWorkspaceFiles(mockWorkspace);

      expect(files).toHaveLength(2);
      expect(files).toContainEqual({ filepath: 'file1.ts', content: 'content' });
      expect(files).toContainEqual({ filepath: 'subdir/file2.ts', content: 'content' });
    });

    it('should skip .git and node_modules', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readdirSync).mockReturnValue(['.git', 'node_modules', 'app.js'] as any);
      vi.mocked(fs.statSync).mockReturnValue({ isDirectory: () => false, size: 100 } as any);
      vi.mocked(fs.readFileSync).mockReturnValue('app');

      const files = listWorkspaceFiles(mockWorkspace);
      expect(files).toHaveLength(1);
      expect(files[0]!.filepath).toBe('app.js');
    });
  });

  describe('getWorkspaceContext', () => {
    it('should format workspace files into a context string', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readdirSync).mockReturnValue(['a.js'] as any);
      vi.mocked(fs.statSync).mockReturnValue({ isDirectory: () => false, size: 100 } as any);
      vi.mocked(fs.readFileSync).mockReturnValue('console.log(1)');

      const context = getWorkspaceContext(mockWorkspace);
      expect(context).toContain('Current Workspace Structure:');
      expect(context).toContain('- a.js');
      expect(context).toContain('--- File: a.js ---');
      expect(context).toContain('console.log(1)');
    });
  });
});
