import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BaseAgent } from '@/core/Agent.js';
import type { RunContext } from '@/core/memory.js';
import { z } from 'zod';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'test-agent',
    name: 'Test Agent',
    systemPrompt: 'You are a test agent.',
    model: 'gpt-4o',
  }),
}));

// Mock OpenAI
const mockParse = vi.fn();
const mockCreate = vi.fn();
vi.mock('openai', () => {
  return {
    default: class {
      chat = {
        completions: {
          parse: mockParse,
          create: mockCreate,
        },
      };
    },
  };
});

// Concrete implementation for testing
class TestAgent extends BaseAgent {
  constructor() {
    super('test-agent');
  }
  async execute(context: RunContext, signal?: AbortSignal): Promise<any> {
    return (this as any).invokeLlm('Extra logic.', 'Do something.', z.object({ ok: z.boolean() }), 'TestSchema', signal);
  }
  public testAssemblePrompt(context: RunContext, customInstructions?: string) {
    return (this as any).assemblePrompt(context, customInstructions);
  }
}

describe('BaseAgent', () => {
  let agent: TestAgent;
  const mockContext: RunContext = {
    id: 'run-1',
    projectName: 'test',
    originalPrompt: 'Build a hello world app',
    workspacePath: '/tmp',
    currentIteration: 0,
    maxIterations: 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { reviewer: [], cicd: [] },
    executionLogs: [],
    memory: {},
    activeAttemptId: 'attempt-1',
    gitRepo: undefined,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new TestAgent();
  });

  describe('assemblePrompt', () => {
    it('should include basic prompt if no custom instructions', () => {
      const prompt = agent.testAssemblePrompt(mockContext);
      expect(prompt).toContain('User Prompt: Build a hello world app');
    });

    it('should use custom instructions if provided', () => {
      const prompt = agent.testAssemblePrompt(mockContext, 'Custom logic instruction');
      expect(prompt).toBe('Custom logic instruction');
    });

    it('should include selected story details if available', () => {
      const contextWithStory = { 
        ...mockContext, 
        pmOutput: { stories: [{ id: '1', title: 'Story 1', description: 'Desc 1' }] },
        selectedStoryIndex: 0
      } as RunContext;
      const prompt = agent.testAssemblePrompt(contextWithStory);
      expect(prompt).toContain('Story 1');
      expect(prompt).toContain('Selected Story:');
    });
  });

  describe('invokeLlm (Hallucination Retry)', () => {
    it('should return parsed result on first try', async () => {
      mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: { ok: true } } }]
      });

      const result = await agent.execute(mockContext);
      expect(result).toEqual({ ok: true });
      expect(mockParse).toHaveBeenCalledTimes(1);
    });

    it('should retry once if first attempt fails and then succeeds with create', async () => {
      // First call (parse) returns null parsed (simulated hallucination)
      mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: null, content: 'Invalid JSON' } }]
      });
      // Second call (create) succeeds
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: '{"ok": true}' } }]
      });

      const result = await agent.execute(mockContext);
      expect(result).toEqual({ ok: true });
      expect(mockParse).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({ content: expect.stringContaining('CRITICAL: Your previous response was invalid') })
          ]),
          response_format: { type: "json_object" }
        }),
        expect.any(Object)
      );
    });

    it('should throw after final failure (3 total attempts)', async () => {
      // First call (parse) fails
      mockParse.mockResolvedValueOnce({
        choices: [{ message: { parsed: null } }]
      });
      // Second and third calls (create) also fail
      mockCreate.mockResolvedValue({
        choices: [{ message: { content: 'invalid' } }]
      });

      await expect(agent.execute(mockContext)).rejects.toThrow(/Schema validation failed after 3 attempts/);
      expect(mockParse).toHaveBeenCalledTimes(1);
      expect(mockCreate).toHaveBeenCalledTimes(2);
    });
  });
});

