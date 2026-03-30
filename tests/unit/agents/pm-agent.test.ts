import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PmAgent } from '@/agents/PmAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'pm',
    name: 'Product Manager',
    systemPrompt: 'You are a PM.',
    model: 'gpt-4o',
  }),
}));

// Mock OpenAI
const mockParse = vi.fn();
vi.mock('openai', () => {
  return {
    default: class {
      chat = {
        completions: {
          parse: mockParse,
        },
      };
    },
  };
});

describe('PmAgent', () => {
  let agent: PmAgent;
  const mockContext: RunContext = {
    id: 'run-1',
    projectName: 'Test Project',
    originalPrompt: 'Build a specific app with X features',
    workspacePath: '/tmp',
    currentIteration: 0,
    maxIterations: 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { reviewer: [], cicd: [] },
    executionLogs: [],
    memory: {},
    activeAttemptId: 'attempt-1',
    gitRepo: undefined,
  } as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new PmAgent();
  });

  it('should include originalPrompt in the prompt sent to LLM', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { stories: [] } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: expect.stringContaining('INITIAL USER PROMPT: "Build a specific app with X features"')
          })
        ])
      }),
      expect.any(Object)
    );
  });
});
