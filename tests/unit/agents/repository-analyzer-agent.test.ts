import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RepositoryAnalyzerAgent } from '@/agents/RepositoryAnalyzerAgent.js';
import type { RunContext } from '@/core/memory.js';

describe('RepositoryAnalyzerAgent', () => {
  let agent: RepositoryAnalyzerAgent;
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
  } as unknown as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new RepositoryAnalyzerAgent();
  });

  it('should return simulated repository analysis', async () => {
    const result = await agent.execute(mockContext);

    expect(result.techStack).toContain('Node.js');
    expect(result.stories).toHaveLength(2);
    expect(result.stories[0]).toHaveProperty('id');
    expect(result.stories[0]).toHaveProperty('title');
  });
});
