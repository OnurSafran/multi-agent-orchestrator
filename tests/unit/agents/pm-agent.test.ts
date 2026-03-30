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
    projectName: 'TestProject',
    originalPrompt: 'Build a Hello World app',
    workspacePath: '/tmp',
    currentIteration: 0,
    maxIterations: 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { reviewer: [], cicd: [] },
    executionLogs: [],
    memory: {},
    activeAttemptId: 'attempt-1',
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
            content: expect.stringContaining('Build a Hello World app')
          })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should include user tweaks if provided', async () => {
    const contextWithTweaks = {
        ...mockContext,
        userRevisions: {
            ...mockContext.userRevisions,
            pm: ['Make it more mobile friendly']
        }
    } as RunContext;

    mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: { stories: [] } } }]
    });

    await agent.execute(contextWithTweaks);

    expect(mockParse).toHaveBeenCalledWith(
        expect.objectContaining({
            messages: expect.arrayContaining([
                expect.objectContaining({
                    content: expect.stringContaining('Make it more mobile friendly')
                }),
                expect.objectContaining({
                    content: expect.stringContaining('REVISED stories')
                })
            ])
        }),
        expect.any(Object)
    );
  });
});
