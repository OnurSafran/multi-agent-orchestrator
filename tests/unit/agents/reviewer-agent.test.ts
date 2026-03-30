import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReviewerAgent } from '@/agents/ReviewerAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'reviewer',
    name: 'Reviewer',
    systemPrompt: 'You are a Reviewer.',
    model: 'gpt-4o',
  }),
}));

// Mock Tools
vi.mock('@/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue([]),
  getGitDiff: vi.fn().mockReturnValue('Mock Diff Content'),
  getSpecificFilesContext: vi.fn().mockReturnValue('Mock Code Context')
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

describe('ReviewerAgent', () => {
  let agent: ReviewerAgent;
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
    builderOutput: {
      files: [{ filepath: 'index.js', content: 'console.log("hello")' }],
      entrypointCmd: 'node index.js',
      installCmd: 'npm install'
    },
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
    agent = new ReviewerAgent();
  });

  it('should include architect plan and builder output in the prompt', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { valid: true, feedback: 'Great job!', issues: [], score: 9 } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
            expect.objectContaining({
                content: expect.stringContaining('Review Task')
            }),
            expect.objectContaining({
                content: expect.stringContaining('["Node.js","Express"]')
            })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should handle rejection scenarios', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { valid: false, feedback: 'Fix error in index.js', issues: [{ file: 'index.js', line: 10, error: 'Syntax error', severity: 'blocker' }], score: 4 } } }]
    });

    const result = await agent.execute(mockContext);

    expect(result.valid).toBe(false);
    expect(result.feedback).toBe('Fix error in index.js');
  });
});
