import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ArchitectAgent } from '@/agents/ArchitectAgent.js';
import type { RunContext } from '@/core/memory.js';

const { mockFindUnique } = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
}));

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'architect',
    name: 'Architect',
    systemPrompt: 'You are an Architect.',
    model: 'gpt-4o',
  }),
}));

// Mock Database
vi.mock('@/core/db.js', () => ({
  db: {
    projectMemory: {
      findUnique: mockFindUnique
    }
  }
}));

// Mock Tools
vi.mock('@/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue([
    { filepath: 'src/app.ts' },
    { filepath: 'package.json' }
  ]),
  getSpecificFilesContext: vi.fn().mockReturnValue('Mock Context')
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

describe('ArchitectAgent', () => {
  let agent: ArchitectAgent;
  const mockContext: RunContext = {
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
  } as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new ArchitectAgent();
    mockFindUnique.mockResolvedValue(null);
  });

  it('should include project name and prompt in LLM call', async () => {
    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { techStack: ['React'], conflict_detected: false, schemaSuggestions: '', instructions: [], conflict_resolutions: null } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: expect.stringContaining('Project Name: TestProject')
          })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should include existing tech stack from DB if available', async () => {
    mockFindUnique.mockResolvedValue({
      techStack: ['Node.js', 'Express'],
      globalRules: 'Use ES modules'
    });

    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { techStack: ['Node.js', 'Express'], conflict_detected: false, schemaSuggestions: '', instructions: [], conflict_resolutions: null } } }]
    });

    await agent.execute(mockContext);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining('["Node.js","Express"]')
          })
        ])
      }),
      expect.any(Object)
    );
  });

  it('should handle conflict resolutions if selectedResolutionIndex is provided', async () => {
    const contextWithConflict: RunContext = {
      ...mockContext,
      selectedResolutionIndex: 0,
      architectOutput: {
        techStack: ['React'],
        schemaSuggestions: '',
        instructions: [],
        conflict_detected: true,
        conflict_resolutions: ['Path A', 'Path B']
      }
    } as RunContext;

    mockParse.mockResolvedValueOnce({
      choices: [{ message: { parsed: { techStack: ['Path A'], conflict_detected: false, schemaSuggestions: '', instructions: [], conflict_resolutions: null } } }]
    });

    const result = await agent.execute(contextWithConflict);

    expect(mockParse).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining('CRITICAL OVERRIDE')
          }),
          expect.objectContaining({
            content: expect.stringContaining('Path A')
          })
        ])
      }),
      expect.any(Object)
    );
    
    // Result's conflict_detected should be forced to false
    expect(result.conflict_detected).toBe(false);
  });

  it('should include user revisions in the prompt', async () => {
    const contextWithFeedback = {
        ...mockContext,
        userRevisions: {
            ...mockContext.userRevisions,
            architect: ['Please use Postgres instead of MySQL']
        }
    } as RunContext;

    mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: { techStack: ['Postgres'], conflict_detected: false, schemaSuggestions: '', instructions: [], conflict_resolutions: null } } }]
    });

    await agent.execute(contextWithFeedback);

    expect(mockParse).toHaveBeenCalledWith(
        expect.objectContaining({
            messages: expect.arrayContaining([
                expect.objectContaining({
                    content: expect.stringContaining('Please use Postgres instead of MySQL')
                })
            ])
        }),
        expect.any(Object)
    );
  });
});
