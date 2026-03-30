import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CiCdExecutorAgent } from '@/agents/CiCdExecutorAgent.js';
import type { RunContext } from '@/core/memory.js';
import fs from 'node:fs';
import { DockerSandboxManager } from '@/sandbox/docker.js';

// Mock Agent registry
vi.mock('@/core/registry.js', () => ({
  loadAgentConfig: vi.fn().mockReturnValue({
    id: 'cicd',
    name: 'CI/CD',
    systemPrompt: 'You are a CI/CD agent.',
    model: 'gpt-4o',
  }),
}));

// Mock DockerSandboxManager
vi.mock('@/sandbox/docker.js', () => {
    const mockExecuteInSandbox = vi.fn();
    return {
        DockerSandboxManager: {
            getInstance: vi.fn().mockReturnValue({
                executeInSandbox: mockExecuteInSandbox
            })
        }
    };
});

// Mock node:fs
vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    rmSync: vi.fn(),
  }
}));

// Mock Tools
vi.mock('@/core/tools.js', () => ({
  listWorkspaceFiles: vi.fn().mockReturnValue([]),
  saveCodeToDisk: vi.fn(),
}));

describe('CiCdExecutorAgent', () => {
  let agent: CiCdExecutorAgent;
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
    },
    lastBuildCmds: {
        installCmd: 'npm install',
        entrypointCmd: 'npm test',
        files: ['index.js']
    }
  } as unknown as RunContext;

  beforeEach(() => {
    vi.clearAllMocks();
    agent = new CiCdExecutorAgent();
    (fs.existsSync as any).mockReturnValue(true);
    (fs.readFileSync as any).mockReturnValue('{}');
  });

  it('should execute command in sandbox and return result with node image', async () => {
    const mockSandbox = DockerSandboxManager.getInstance();
    (mockSandbox.executeInSandbox as any).mockResolvedValueOnce({
      agent: 'ci_cd_executor',
      exit_code: 0,
      status: 'pass',
      stdout: 'Tests passed',
      stderr: ''
    });

    const result = await agent.execute(mockContext);

    expect(result.status).toBe('pass');
    expect(mockSandbox.executeInSandbox).toHaveBeenCalledWith(
        'run-1',
        'npm install && npm test',
        '/tmp/test-workspace',
        expect.objectContaining({ image: 'node:20-alpine' }),
        undefined,
        undefined
    );
  });

  it('should use python image for python projects', async () => {
    const pythonContext = {
        ...mockContext,
        architectOutput: {
            ...mockContext.architectOutput,
            techStack: ['Python', 'Django']
        }
    } as unknown as RunContext;

    const mockSandbox = DockerSandboxManager.getInstance();
    (mockSandbox.executeInSandbox as any).mockResolvedValueOnce({
        agent: 'ci_cd_executor',
        exit_code: 0,
        status: 'pass',
        stdout: 'Python tests passed',
        stderr: ''
    });

    await agent.execute(pythonContext);

    expect(mockSandbox.executeInSandbox).toHaveBeenCalledWith(
        'run-1',
        'npm install && npm test',
        '/tmp/test-workspace',
        expect.objectContaining({ image: 'python:3.12-alpine' }),
        undefined,
        undefined
    );
  });

  it('should skip sandbox for static web projects', async () => {
    (fs.existsSync as any).mockImplementation((path: string) => {
        if (path.endsWith('index.html')) return true;
        if (path.endsWith('package.json')) return false;
        return true;
    });

    const result = await agent.execute(mockContext);

    expect(result.stdout).toBe('Static web project — validation passed.');
    const mockSandbox = DockerSandboxManager.getInstance();
    expect(mockSandbox.executeInSandbox).not.toHaveBeenCalled();
  });
});
