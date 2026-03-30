import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as registry from '@/core/registry.js';
import * as memory from '@/core/memory.js';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

// Mock fs and child_process
const { mockExistsSyncRegistry } = vi.hoisted(() => ({
  mockExistsSyncRegistry: vi.fn(),
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: mockExistsSyncRegistry,
    default: {
      ...actual,
      existsSync: mockExistsSyncRegistry,
      readFileSync: vi.fn(),
      mkdirSync: vi.fn(),
      rmSync: vi.fn(),
      readdirSync: vi.fn(),
      statSync: vi.fn(),
    }
  };
});

const { mockMkdir, mockRm, mockReaddir, mockStat } = vi.hoisted(() => ({
  mockMkdir: vi.fn().mockResolvedValue(undefined),
  mockRm: vi.fn().mockResolvedValue(undefined),
  mockReaddir: vi.fn().mockResolvedValue([]),
  mockStat: vi.fn().mockResolvedValue({}),
}));

vi.mock('node:fs/promises', () => ({
  default: {
    mkdir: mockMkdir,
    rm: mockRm,
    readdir: mockReaddir,
    stat: mockStat,
  },
  mkdir: mockMkdir,
  rm: mockRm,
  readdir: mockReaddir,
  stat: mockStat,
}));

vi.mock('node:child_process', () => ({
  execSync: vi.fn(),
  execFile: vi.fn((_file, _args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (cb) cb(null, { stdout: '' }, '');
    return {} as any;
  }),
}));

describe('core/registry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should load and parse agent config from markdown', () => {
    (fs.existsSync as any).mockReturnValue(true);
    (fs.readFileSync as any).mockReturnValue(`
# Agent Header
\`\`\`yaml
name: Test Agent
role: test
systemPrompt: You are a test.
\`\`\`
`);

    const config = registry.loadAgentConfig('test-agent');
    expect(config.name).toBe('Test Agent');
    expect(config.systemPrompt).toBe('You are a test.');
  });

  it('should throw error if config file missing', () => {
    (fs.existsSync as any).mockReturnValue(false);
    expect(() => registry.loadAgentConfig('missing')).toThrow('Agent configuration not found');
  });
});

describe('core/memory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createWorkspace', () => {
    it('should initialize fresh repo if no gitRepo provided', async () => {
        (fs.existsSync as any).mockReturnValue(false);
        const wsPath = await memory.createWorkspace('run-1');
        expect(wsPath).toContain('workspaces/run-1');
        const { execFile } = await import('node:child_process');
        expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['init']), expect.any(Object), expect.any(Function));
        expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['commit', '--allow-empty']), expect.any(Object), expect.any(Function));
    });

    it('should clone repo if gitRepo provided', async () => {
        (fs.existsSync as any).mockReturnValue(false);
        await memory.createWorkspace('run-1', 'https://github.com/user/repo.git');
        const { execFile } = await import('node:child_process');
        expect(execFile).toHaveBeenCalledWith('git', expect.arrayContaining(['clone', 'https://github.com/user/repo.git', '.']), expect.any(Object), expect.any(Function));
    });
  });

  describe('cleanupOrphanedWorkspaces', () => {
    it('should delete orphaned and old directories', async () => {
        const { existsSync } = await import('node:fs');
        (existsSync as any).mockReturnValue(true);
        
        const { default: fsPromises } = await import('node:fs/promises');
        (fsPromises.readdir as any).mockResolvedValue([
            { name: 'run-orphaned', isDirectory: () => true },
            { name: 'run-active', isDirectory: () => true }
        ]);
        const now = Date.now();
        (fsPromises.stat as any).mockImplementation((p: string) => ({
            mtimeMs: p.includes('orphaned') ? now - 10 * 60 * 1000 : now
        }));

        await memory.cleanupOrphanedWorkspaces(['run-active']);
        expect(fsPromises.rm).toHaveBeenCalledWith(expect.stringContaining('orphaned'), expect.any(Object));
        expect(fsPromises.rm).not.toHaveBeenCalledWith(expect.stringContaining('active'), expect.any(Object));
    });
  });
});
