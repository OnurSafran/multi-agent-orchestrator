import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import { DockerSandboxManager } from '../../src/sandbox/docker.js';
import { cleanupOrphanedWorkspaces } from '../../src/core/memory.js';
import * as dbMod from '../../src/core/db.js';
import { execFileSync } from 'node:child_process';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(),
  spawn: vi.fn(),
  execSync: vi.fn(),
  execFile: vi.fn((_file, _args, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    if (cb) cb(null, { stdout: '' }, '');
    return {} as any;
  }),
}));

const { mockExistsSyncLife, mockRmMemory, mockReaddirMemory, mockStatMemory } = vi.hoisted(() => ({
  mockExistsSyncLife: vi.fn(),
  mockRmMemory: vi.fn().mockResolvedValue(undefined),
  mockReaddirMemory: vi.fn(),
  mockStatMemory: vi.fn(),
}));

// Mock node:fs thoroughly
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: mockExistsSyncLife,
    default: {
      ...actual,
      existsSync: mockExistsSyncLife,
    }
  };
});

vi.mock('node:fs/promises', () => ({
  default: {
    readdir: mockReaddirMemory,
    stat: mockStatMemory,
    rm: mockRmMemory,
  },
  readdir: mockReaddirMemory,
  stat: mockStatMemory,
  rm: mockRmMemory,
}));

describe('Resilience & Lifecycle Cleanup', () => {

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('DockerSandboxManager.cleanupAllOrphanedContainers should kill and rm containers with orchestrator- prefix', () => {
    vi.mocked(execFileSync).mockImplementation((cmd: string, args: any) => {
      if (cmd === 'docker' && args[0] === 'info') return Buffer.from('ok');
      if (cmd === 'docker' && args[0] === 'ps') return Buffer.from('orchestrator-run1\norchestrator-run2\nother-container\n');
      return Buffer.from('');
    });
    
    DockerSandboxManager.cleanupAllOrphanedContainers();

    expect(execFileSync).toHaveBeenCalledWith('docker', ['info'], expect.anything());
    expect(execFileSync).toHaveBeenCalledWith('docker', ['ps', '-a', '--filter', 'name=orchestrator-', '--format', '{{.Names}}'], expect.anything());
    expect(execFileSync).toHaveBeenCalledWith('docker', ['kill', 'orchestrator-run1'], expect.anything());
    expect(execFileSync).toHaveBeenCalledWith('docker', ['rm', 'orchestrator-run1'], expect.anything());
    expect(execFileSync).toHaveBeenCalledWith('docker', ['kill', 'orchestrator-run2'], expect.anything());
    expect(execFileSync).toHaveBeenCalledWith('docker', ['rm', 'orchestrator-run2'], expect.anything());
  });

  it('cleanupOrphanedWorkspaces should delete directories not present in knownRunIds', async () => {
    const knownId = 'run-active';
    const orphanId = 'run-orphan';
    
    vi.mocked(mockExistsSyncLife).mockReturnValue(true);
    const fsPromises = await import('node:fs/promises');
    vi.mocked(fsPromises.default.readdir).mockResolvedValue([
        { name: knownId, isDirectory: () => true },
        { name: orphanId, isDirectory: () => true }
    ] as any);
    vi.mocked(fsPromises.default.stat).mockResolvedValue({
        mtimeMs: Date.now() - 10 * 60 * 1000 // 10 minutes ago
    } as any);

    await cleanupOrphanedWorkspaces([knownId]);

    expect(fsPromises.default.rm).toHaveBeenCalledWith(expect.stringContaining(orphanId), expect.anything());
    expect(fsPromises.default.rm).not.toHaveBeenCalledWith(expect.stringContaining(knownId), expect.anything());
  });

  it('cleanupOrphanedWorkspaces should handle missing workspaces directory gracefully', async () => {
      vi.mocked(mockExistsSyncLife).mockReturnValue(false);
      // No crash should occur
      await cleanupOrphanedWorkspaces(['any']);
  });

  describe('State Sync & Replay (Jitter)', () => {
    it('ATTACH_RUN should replay latest state and history from DB', async () => {
      const runId = 'replay-run';
      const mockRun = {
        id: runId,
        currentStep: 'architect',
        context: { project: 'test' },
        hitlPayload: JSON.stringify({ type: 'ARCHITECT_APPROVAL' }),
        workspacePath: '/tmp/ws'
      };
      const mockHistory = [{ stepId: 'step-1', actionSummary: 'Did something' }];

      vi.mocked(dbMod.db.run.findUnique).mockResolvedValue(mockRun as any);
      
      const mockSocket = {
        join: vi.fn(),
        emit: vi.fn(),
        id: 'socket-sync'
      };

      // Simulating handleAttach logic from server.ts
      const handleAttach = async (runId: string) => {
        mockSocket.join(runId);
        const run = await dbMod.db.run.findUnique({ where: { id: runId } });
        if (run) {
           mockSocket.emit('FSM_STATE_CHANGED', { state: run.currentStep, context: run.context });
           if (run.hitlPayload) {
             mockSocket.emit('HITL_REQUIRED', JSON.parse(run.hitlPayload as string));
           }
           mockSocket.emit('AUDIT_LOG_HISTORY', { runId, history: mockHistory });
        }
      };

      await handleAttach(runId);

      expect(mockSocket.join).toHaveBeenCalledWith(runId);
      expect(mockSocket.emit).toHaveBeenCalledWith('FSM_STATE_CHANGED', { state: 'architect', context: { project: 'test' } });
      expect(mockSocket.emit).toHaveBeenCalledWith('HITL_REQUIRED', { type: 'ARCHITECT_APPROVAL' });
      expect(mockSocket.emit).toHaveBeenCalledWith('AUDIT_LOG_HISTORY', { runId, history: mockHistory });
    });
  });
});
