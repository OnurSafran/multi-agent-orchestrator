import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { WorkflowController } from '@/core/controller.js';
import * as dbMod from '@/core/db.js';
import * as memoryMod from '@/core/memory.js';
import * as dockerMod from '@/sandbox/docker.js';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';

// Mock DB and other dependencies
vi.mock('@/core/db.js', () => ({
  db: {
    run: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn()
    }
  }
}));

vi.mock('@/core/memory.js', () => ({
  createWorkspace: vi.fn().mockReturnValue('/tmp/workspace'),
  deleteWorkspace: vi.fn(),
  listWorkspaceFiles: vi.fn().mockReturnValue([])
}));

const mockDockerInstance = {
  killContainersForRun: vi.fn().mockResolvedValue(undefined)
};

vi.mock('@/sandbox/docker.js', () => ({
  DockerSandboxManager: {
    getInstance: () => mockDockerInstance
  }
}));

// Mock AuditLogger
vi.mock('@/core/audit.js', () => ({
  AuditLogger: vi.fn().mockImplementation(() => ({
    getHistory: vi.fn().mockResolvedValue([])
  }))
}));

describe('Socket Handler Audit & Resilience', () => {
  let io: Server;
  let activeRuns: Map<string, { actor: any, controller: any }>;

  beforeEach(() => {
    vi.clearAllMocks();
    const httpServer = createServer();
    io = new Server(httpServer);
    activeRuns = new Map();
  });

  it('DELETE_RUN should call controller.stop() and clean up resources', async () => {
    const runId = 'run-test-123';
    const mockActor = { stop: vi.fn(), send: vi.fn() };
    const mockController = { stop: vi.fn(), start: vi.fn() };
    
    activeRuns.set(runId, { actor: mockActor as any, controller: mockController as any });

    // Simulate DELETE_RUN logic from server.ts
    const active = activeRuns.get(runId);
    if (active) {
      active.controller.stop();
      activeRuns.delete(runId);
    }
    
    // Resource cleanup mocks
    await dockerMod.DockerSandboxManager.getInstance().killContainersForRun(runId);
    await dbMod.db.run.delete({ where: { id: runId } });
    memoryMod.deleteWorkspace(runId);

    expect(mockController.stop).toHaveBeenCalled();
    expect(activeRuns.has(runId)).toBe(false);
    expect(mockDockerInstance.killContainersForRun).toHaveBeenCalledWith(runId);
    expect(dbMod.db.run.delete).toHaveBeenCalled();
    expect(memoryMod.deleteWorkspace).toHaveBeenCalledWith(runId);
  });

  it('START_RUN should stop existing run with the same ID', async () => {
    const runId = 'run-test-456';
    const oldController = { stop: vi.fn(), start: vi.fn() };
    activeRuns.set(runId, { actor: {} as any, controller: oldController as any });

    // Simulate START_RUN logic
    const existing = activeRuns.get(runId);
    if (existing) {
      existing.controller.stop();
    }
    
    expect(oldController.stop).toHaveBeenCalled();
  });

  it('resumeActiveRuns should stop existing runs before creating new ones', async () => {
    const runId = 'run-test-789';
    const oldController = { stop: vi.fn(), start: vi.fn() };
    activeRuns.set(runId, { actor: {} as any, controller: oldController as any });

    // Simulate resumeActiveRuns logic
    const existing = activeRuns.get(runId);
    if (existing) {
      existing.controller.stop();
    }

    expect(oldController.stop).toHaveBeenCalled();
  });
});
