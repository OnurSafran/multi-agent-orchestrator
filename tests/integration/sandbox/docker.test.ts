import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DockerSandboxManager } from '@/sandbox/docker.js';
import { spawn, execFileSync } from 'child_process';
import { EventEmitter } from 'events';

vi.mock('child_process', () => ({
  execFileSync: vi.fn(),
  spawn: vi.fn(),
}));

describe('DockerSandboxManager', () => {
  let manager: DockerSandboxManager;

  beforeEach(() => {
    vi.clearAllMocks();
    manager = DockerSandboxManager.getInstance();
    // Reset private activeContainers map manually if possible, 
    // but since it's a singleton we use unique test runIds to avoid cross-contamination.
  });

  it('should be a singleton', () => {
    const m2 = DockerSandboxManager.getInstance();
    expect(manager).toBe(m2);
  });

  it('should check docker availability', () => {
    vi.mocked(execFileSync).mockReturnValue(Buffer.from('info'));
    expect(DockerSandboxManager.isAvailable()).toBe(true);

    vi.mocked(execFileSync).mockImplementation(() => { throw new Error(); });
    expect(DockerSandboxManager.isAvailable()).toBe(false);
  });

  it('should track and kill containers for a run', async () => {
    const runId = 'test-run-track';
    
    // Create a mock child process that doesn't close immediately
    const mockChild = new EventEmitter() as any;
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    mockChild.kill = vi.fn();
    
    vi.mocked(spawn).mockReturnValue(mockChild);

    // Start a sandbox execution (it's async)
    const execPromise = manager.executeInSandbox(runId, 'echo hi', '/tmp');
    
    // Ensure the event loop has a chance to execute the track push
    await new Promise(resolve => setTimeout(resolve, 0));

    // While it's running, it should be in the tracking map
    expect(manager.getActiveContainerCount(runId)).toBe(1);

    // Resolve the promise by emitting close
    mockChild.emit('close', 0);
    await execPromise;

    // After done, it should be removed
    expect(manager.getActiveContainerCount(runId)).toBe(0);
  });

  it('should force kill containers', async () => {
    const runId = 'kill-run-force';
    
    const mockChild = new EventEmitter() as any;
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    mockChild.kill = vi.fn(); // Note: spawn child.kill is called on timeout, but manual force kill (killContainersForRun) calls execFileSync('docker kill')

    vi.mocked(spawn).mockReturnValue(mockChild);

    manager.executeInSandbox(runId, 'sleep 100', '/tmp');
    
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(manager.getActiveContainerCount(runId)).toBe(1);

    await manager.killContainersForRun(runId);
    
    expect(execFileSync).toHaveBeenCalledWith('docker', ['kill', expect.stringContaining(`orchestrator-${runId}`)], expect.any(Object));
    expect(manager.getActiveContainerCount(runId)).toBe(0);

    // Clean up the dangling promise
    mockChild.emit('close', 0);
  });

  it('should execute with read-only volume mount and disabled shell (BUG-F & BUG-G coverage)', async () => {
    const runId = 'isolation-test';
    const workspacePath = '/tmp/workspace';
    
    const mockChild = new EventEmitter() as any;
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    vi.mocked(spawn).mockReturnValue(mockChild);

    const execPromise = manager.executeInSandbox(runId, 'node test.js', workspacePath);
    mockChild.emit('close', 0); // instantly resolve
    await execPromise;

    // Verify spawn was called exactly once
    expect(spawn).toHaveBeenCalledTimes(1);
    const [cmd, args, opts] = vi.mocked(spawn).mock.calls[0] as unknown as [string, string[], any];
    
    expect(cmd).toBe('docker');
    
    // Confirm architecture specs correctly enforced:
    // 1. Volumes are mounted as read-only (ro) to prevent host pollution
    expect(args).toContain(`-v`);
    expect(args).toContain(`${workspacePath}:/workspace:ro`);
    
    // 2. Hide host Git dir
    expect(args).toContain(`--tmpfs`);
    expect(args).toContain(`/workspace/.git`);
    
    // 3. Command formatting handles single quote evasion properly
    expect(args).toContain(`sh`);
    expect(args).toContain(`-c`);
    
    // 4. Shell evaluation on the host Node side MUST be false to prevent injection 
    expect(opts.shell).toBe(false);
  });
  
  it('should respect AbortSignal (BUG-W coverage)', async () => {
    const runId = 'abort-test';
    const abortController = new AbortController();
    
    // Create a mock child process that doesn't close immediately
    const mockChild = new EventEmitter() as any;
    mockChild.stdout = new EventEmitter();
    mockChild.stderr = new EventEmitter();
    mockChild.kill = vi.fn();
    
    vi.mocked(spawn).mockReturnValue(mockChild);

    const execPromise = manager.executeInSandbox(runId, 'sleep 10', '/tmp', {}, undefined, abortController.signal);
    
    // Trigger abort
    abortController.abort();
    
    // The kill should have been called
    expect(mockChild.kill).toHaveBeenCalledWith('SIGKILL');
    
    // Resolve the process close
    mockChild.emit('close', null); // 125 is set as default for null in code
    
    const result = await execPromise;
    expect(result.status).toBe('fail');
    expect(result.stderr).toBe('Execution Aborted');
  });
});

