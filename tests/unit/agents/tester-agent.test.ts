import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TesterAgent } from '@/agents/TesterAgent.js';
import type { RunContext } from '@/core/memory.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'tester',
    name: 'Tester',
    systemPrompt: 'You are a Tester.',
    model: 'gpt-4o',
  }),
}));

// Mock Tools
vi.mock('@/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue([
    { filepath: 'src/logic.ts' }
  ]),
  getSpecificFilesContext: vi.fn().mockReturnValue('Mock Code Context'),
  getGitDiff: vi.fn(),
  listWorkspaceFilesAtStep: vi.fn()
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

describe('TesterAgent', () => {
  let agent: TesterAgent;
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
      instructions: [{ file: 'src/logic.ts', description: 'Core logic' }],
      conflict_detected: false,
      conflict_resolutions: null
    },
    lastBuildCmds: {
        files: ['src/logic.ts'],
        entrypointCmd: 'node index.js',
        installCmd: 'npm install'
    }
  } as unknown as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new TesterAgent();
  });

  it('should include codebase and tech stack in the prompt', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { files: [{ filepath: 'test.ts', content: 'test("hello", () => {})' }], entrypointCmd: 'vitest run', installCmd: 'npm install' } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
            expect.objectContaining({
                content: expect.stringContaining('Test Authoring Task')
            }),
            expect.objectContaining({
                content: expect.stringContaining('["Node.js","Express"]')
            }),
            expect.objectContaining({
                content: expect.stringContaining('Mock Code Context')
            })
        ])
      }),
      expect.any(Object)
    );
  });
});
