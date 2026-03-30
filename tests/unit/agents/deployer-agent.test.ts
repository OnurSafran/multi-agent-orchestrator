import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DeployerAgent } from '@/agents/DeployerAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'deployer',
    name: 'Deployer',
    systemPrompt: 'You are a Deployer.',
    model: 'gpt-4o',
  }),
}));

describe('DeployerAgent', () => {
  let agent: DeployerAgent;
  const mockLogAction = vi.fn();
  const mockContext = {
    id: 'run-1',
    projectName: 'TestProject',
    gitRepo: undefined,
    originalPrompt: 'Build a Hello World app',
    workspacePath: '/tmp/test-workspace',
    currentIteration: 0,
    maxIterations: 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { reviewer: [], cicd: [] },
    executionLogs: [],
    memory: {},
    activeAttemptId: 'attempt-1',
    txManager: {
        logAction: mockLogAction
    }
  } as unknown as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new DeployerAgent();
  });

  it('should return success and log action if txManager exists', async () => {
    const result = await agent.execute(mockContext);

    expect(result.success).toBe(true);
    expect(mockLogAction).toHaveBeenCalledWith(
        'Deployer',
        expect.stringContaining('Deploying version deploy-'),
        mockContext
    );
  });

  it('should return success even if no txManager', async () => {
    const emptyContext = { ...mockContext, txManager: undefined } as unknown as RunContext;
    const result = await agent.execute(emptyContext);

    expect(result.success).toBe(true);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});
