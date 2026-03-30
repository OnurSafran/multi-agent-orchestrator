import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { logger } from '../core/logger.js';

/**
 * Unified CI/CD execution result — mandatory high-density JSON payload.
 * Architecture §4.4: {agent, exit_code, status, stdout, stderr}
 */
export interface CiCdResult {
  agent: string;
  exit_code: number;
  status: 'pass' | 'fail';
  stdout: string;
  stderr: string;
}

export interface SandboxOptions {
  networkMode?: 'none' | 'bridge';
  timeoutSeconds?: number;
  image?: string;
}

const DEFAULT_OPTIONS: Required<SandboxOptions> = {
  networkMode: 'none',
  timeoutSeconds: 300,
  image: 'node:20-alpine'
};

/**
 * DockerSandboxManager — §4.1, §4.2, §5.2
 *
 * Manages ephemeral Docker containers with:
 * - Per-runId container tracking for rollback termination
 * - 300s TTL timeout envelope
 * - Network isolation (--network none)
 * - .git hiding via --tmpfs
 * - Auto-destruction (--rm)
 */
export class DockerSandboxManager {
  private static instance: DockerSandboxManager;
  private activeContainers: Map<string, Set<string>> = new Map();

  private constructor() {}

  static getInstance(): DockerSandboxManager {
    if (!this.instance) this.instance = new DockerSandboxManager();
    return this.instance;
  }

  /**
   * Execute a command inside an isolated Docker container.
   */
  async executeInSandbox(
    runId: string,
    command: string,
    workspacePath: string,
    opts?: SandboxOptions,
    onLog?: (chunk: string) => void,
    signal?: AbortSignal
  ): Promise<CiCdResult> {
    const o = { ...DEFAULT_OPTIONS, ...opts };
    const containerName = `orchestrator-${runId}-${crypto.randomUUID().slice(0, 8)}`;

    // Track container
    if (!this.activeContainers.has(runId)) {
      this.activeContainers.set(runId, new Set());
    }
    this.activeContainers.get(runId)!.add(containerName);

    logger.debug(`[DockerSandbox] Running in ${containerName}: ${command}`);

    try {
      if (signal?.aborted) throw new Error('Abort before execution started');

      const args = [
        'run', '--rm',
        '--name', containerName,
        '--network', o.networkMode,
        '-v', `${workspacePath}:/workspace:ro`,
        '--tmpfs', '/workspace/.git',       // §4.1: Hide .git from sandbox

        '-w', '/workspace',
        '--memory', '512m',
        '--cpus', '1',
        o.image,
        'sh', '-c', `timeout ${o.timeoutSeconds} sh -c '${command.replace(/'/g, "'\\''")}'`
      ];

      const child = spawn('docker', args, { shell: false });

      const onAbort = () => {
        logger.warn(`[DockerSandbox] Abort signal received for ${containerName}`);
        try {
          // BUG-S1 FIX: Force-kill the container immediately on abort
          execFileSync('docker', ['kill', containerName], { stdio: 'pipe', timeout: 5000 });
        } catch { /* may already be killed */ }
        child.kill('SIGKILL');
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data) => {
        const chunk = data.toString();
        stdout += chunk;
        if (onLog) onLog(chunk);
      });

      child.stderr.on('data', (data) => {
        const chunk = data.toString();
        stderr += chunk;
        if (onLog) onLog(chunk);
      });

      const childExitCode = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error(`Execution Timeout: Command exceeded ${o.timeoutSeconds}s TTL`));
        }, (o.timeoutSeconds + 10) * 1000);

        child.on('close', (code) => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(code === null ? 1 : code); // Treat signal termination (null) as non-zero
        });

        child.on('error', (err) => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        });
      });


      if (childExitCode !== 0) {
         return {
          agent: 'ci_cd_executor',
          exit_code: childExitCode,
          status: 'fail',
          stdout,
          stderr: (signal?.aborted && !stderr) ? 'Execution Aborted' : (stderr || `Process exited with code ${childExitCode}`)
        };
      }

      return { agent: 'ci_cd_executor', exit_code: 0, status: 'pass', stdout, stderr };
    } catch (error: any) {
      const exitCode = error.code === 124 ? 124 : (error.code || 1);
      const stderr = exitCode === 124
        ? `Execution Timeout: Command exceeded ${o.timeoutSeconds}s TTL`
        : (error.stderr || error.message);

      return {
        agent: 'ci_cd_executor',
        exit_code: exitCode,
        status: 'fail',
        stdout: error.stdout || '',
        stderr
      };
    } finally {
      // Auto-cleanup tracking
      this.activeContainers.get(runId)?.delete(containerName);
      if (this.activeContainers.get(runId)?.size === 0) {
        this.activeContainers.delete(runId);
      }
    }
  }

  /**
   * Force-kill all active containers for a run — called during rollback (§3.2).
   */
  async killContainersForRun(runId: string): Promise<void> {
    const containers = this.activeContainers.get(runId);
    if (!containers || containers.size === 0) return;

    logger.warn(`[DockerSandbox] Killing ${containers.size} container(s) for run ${runId}`);
    for (const name of containers) {
      try {
        // BUG-R FIX: Use execFileSync instead of execSync with string interpolation
        // to prevent command injection via container names.
        execFileSync('docker', ['kill', name], { stdio: 'pipe', timeout: 5000 });
      } catch {
        // Container may already be gone — non-fatal
      }
    }
    this.activeContainers.delete(runId);
  }

  /**
   * Global cleanup of all orchestrator containers — called on server startup (§1.1).
   * Ensures no zombie containers remain from previous sessions.
   */
  static cleanupAllOrphanedContainers(): void {
    try {
      logger.info(`[DockerSandbox] Scanning for orphaned orchestrator containers...`);
      if (!this.isAvailable()) {
        logger.info(`[DockerSandbox] Docker not available, skipping global cleanup.`);
        return;
      }
      const rawOutput = execFileSync('docker', ['ps', '-a', '--filter', 'name=orchestrator-', '--format', '{{.Names}}'], { stdio: 'pipe' });
      const output = rawOutput ? rawOutput.toString() : '';
      const names = output.trim().split('\n').filter(n => n.startsWith('orchestrator-'));
      
      if (names.length === 0) return;

      logger.warn(`[DockerSandbox] Found ${names.length} orphaned container(s). Killing...`);
      for (const name of names) {
        try {
          execFileSync('docker', ['kill', name], { stdio: 'pipe', timeout: 5000 });
          execFileSync('docker', ['rm', name], { stdio: 'pipe', timeout: 5000 });
        } catch { /* Ignore */ }
      }
      logger.info(`[DockerSandbox] Orphaned container cleanup complete.`);
    } catch (err: any) {
      logger.warn(`[DockerSandbox] Global cleanup failed (non-fatal): ${err.message}`);
    }
  }

  /**
   * Check if Docker daemon is accessible.
   */
  static isAvailable(): boolean {
    try {
      // BUG-R FIX: Use execFileSync for Docker availability check
      execFileSync('docker', ['info'], { stdio: 'pipe', timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  getActiveContainerCount(runId: string): number {
    return this.activeContainers.get(runId)?.size ?? 0;
  }
}
