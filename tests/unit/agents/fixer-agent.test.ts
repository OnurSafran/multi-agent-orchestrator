import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FixerAgent } from '@/agents/FixerAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'fixer',
    name: 'Fixer',
    systemPrompt: 'You are a Fixer.',
    model: 'gpt-4o',
  }),
}));

// Mock Tools
vi.mock('@/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue([
    { filepath: 'index.js' }
  ]),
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

describe('FixerAgent', () => {
  let agent: FixerAgent;
  const mockContext = {
    id: 'run-1',
    projectName: 'TestProject',
    gitRepo: undefined,
    originalPrompt: 'Build a Hello World app',
    workspacePath: '/tmp/test-workspace',
    currentIteration: 1,
    maxIterations: 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { 
        reviewer: [], 
        cicd: [{ agent: 'ci_cd_executor', exit_code: 1, status: 'fail', stdout: 'Ran 1 test', stderr: 'Error: Test failed at line 10 in index.js' }] 
    },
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
    agent = new FixerAgent();
  });

  it('should include CI/CD logs and previous codebase in the prompt', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { files: [{ filepath: 'index.js', content: 'console.log("fixed hello")' }], entrypointCmd: 'node index.js', installCmd: 'npm install' } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
            expect.objectContaining({
                content: expect.stringContaining('Precision Fix Task')
            }),
            expect.objectContaining({
                content: expect.stringContaining('CI/CD Execution Logs')
            }),
            expect.objectContaining({
                content: expect.stringContaining('Error: Test failed at line 10 in index.js')
            })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should include reviewer feedback if available', async () => {
    const contextWithReview = {
        ...mockContext,
        systemLogs: {
            ...mockContext.systemLogs,
            reviewer: [{ file: 'index.js', line: 10, error: 'Indentation', severity: 'warning' }]
        },
        userRevisions: {
            ...mockContext.userRevisions,
            fixer: ['Code is messy']
        }
    } as unknown as RunContext;

    mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: { files: [{ filepath: 'index.js', content: '  console.log("formatted hello")' }], entrypointCmd: 'node index.js', installCmd: 'npm install' } } }]
    });

    await agent.execute(contextWithReview);

    expect(mockParse).toHaveBeenCalledWith(
        expect.objectContaining({
            messages: expect.arrayContaining([
                expect.objectContaining({
                    content: expect.stringContaining('Code is messy')
                }),
                expect.objectContaining({
                    content: expect.stringContaining('Indentation')
                })
            ])
        }),
        expect.any(Object)
    );
  });
});
