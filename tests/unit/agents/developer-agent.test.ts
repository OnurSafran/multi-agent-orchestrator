import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DeveloperAgent } from '@/agents/DeveloperAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'developer',
    name: 'Developer',
    systemPrompt: 'You are a Developer.',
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

describe('DeveloperAgent', () => {
  let agent: DeveloperAgent;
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
    pmOutput: {
      stories: [{ id: '1', title: 'Hello Story', description: 'Desc' }]
    },
    selectedStoryIndex: 0,
    architectOutput: {
      techStack: ['Node.js', 'Express'],
      schemaSuggestions: 'None',
      instructions: [{ file: 'index.js', description: 'Entry point' }],
      conflict_detected: false,
      conflict_resolutions: null
    }
  } as unknown as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new DeveloperAgent();
  });

  it('should include story and architect plan in the prompt sent to LLM', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { files: [{ filepath: 'index.js', content: 'console.log("hello")' }], entrypointCmd: 'node index.js', installCmd: 'npm install' } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining('Hello Story')
          }),
          expect.objectContaining({
            content: expect.stringContaining('["Node.js","Express"]')
          })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should handle missing story or plan gracefully', async () => {
    const emptyContext = {
        ...mockContext,
        selectedStoryIndex: undefined,
        architectOutput: undefined
    } as unknown as RunContext;

    mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: { files: [], entrypointCmd: null, installCmd: null } } }]
    });

    await agent.execute(emptyContext);

    expect(mockParse).toHaveBeenCalledWith(
        expect.objectContaining({
            messages: expect.arrayContaining([
                expect.objectContaining({
                    content: expect.stringContaining('User Story')
                }),
                expect.objectContaining({
                    content: expect.stringContaining('Tech Stack')
                })
            ])
        }),
        expect.any(Object)
    );
  });
});
