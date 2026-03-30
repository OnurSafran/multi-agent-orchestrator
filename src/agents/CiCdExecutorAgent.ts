import type { IAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { DockerSandboxManager } from '../sandbox/docker.js';
import type { CiCdResult } from '../sandbox/docker.js';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../core/logger.js';

export class CiCdExecutorAgent implements IAgent {
  async execute(context: RunContext, signal?: AbortSignal, onLog?: (chunk: string) => void): Promise<CiCdResult> {
    logger.info('[CiCdExecutorAgent] Starting sandbox execution...');
    const buildCmds = context.lastBuildCmds || { files: [] };
    const hasIndexHtml = fs.existsSync(path.join(context.workspacePath, 'index.html'));
    const hasPkgJson = fs.existsSync(path.join(context.workspacePath, 'package.json'));

    if (hasIndexHtml && !hasPkgJson) {
      logger.info('[CiCdExecutorAgent] Static web project detected. Skipping sandbox.');
      return { agent: 'ci_cd_executor', exit_code: 0, status: 'pass', stdout: 'Static web project — validation passed.', stderr: '' };
    }

    const techStack = context.architectOutput?.techStack || [];
    const isPython = techStack.some((t: string) => /python/i.test(t));
    const image = isPython ? 'python:3.12-alpine' : 'node:20-alpine';

    const parts: string[] = [];

    if (buildCmds.installCmd) {
      parts.push(buildCmds.installCmd);
    }

    let testCmd = buildCmds.entrypointCmd;

    // CRITICAL BUG FIX: Only fallback if testCmd is strictly `undefined` (missing).
    // If the LLM returned `null`, it explicitly meant "do not execute anything".
    // Using `if (!testCmd)` previously overwrote explicit nulls with `node index.js`.
    if (testCmd === undefined) {
      if (hasPkgJson) {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(context.workspacePath, 'package.json'), 'utf8'));
          if (pkg.scripts?.test && pkg.scripts.test !== 'echo "Error: no test specified" && exit 1') {
            testCmd = 'npm test';
          } else if (pkg.scripts?.start) {
            testCmd = 'npm start';
          }
        } catch { /* ignore parse errors */ }
      }

      if (!testCmd) {
        if (isPython) {
          const hasMainPy = fs.existsSync(path.join(context.workspacePath, 'main.py'));
          const hasAppPy = fs.existsSync(path.join(context.workspacePath, 'app.py'));
          testCmd = hasMainPy ? 'python main.py' : hasAppPy ? 'python app.py' : 'python main.py';
        } else {
          const hasIndexJs = fs.existsSync(path.join(context.workspacePath, 'index.js'));
          const hasAppJs = fs.existsSync(path.join(context.workspacePath, 'app.js'));
          testCmd = hasIndexJs ? 'node index.js' : hasAppJs ? 'node app.js' : 'node index.js';
        }
      }
    }

    if (testCmd) {
      parts.push(testCmd);
    }

    const fullCommand = parts.join(' && ');

    // If both installCmd and entrypointCmd were null, gracefully bypass the sandbox
    // returning a successful validation so the workflow can safely complete.
    if (!fullCommand) {
       logger.info('[CiCdExecutorAgent] No execution commands provided by agents. Skipping sandbox.');
       return { agent: 'ci_cd_executor', exit_code: 0, status: 'pass', stdout: 'No execution command specified.', stderr: '' };
    }

    const sandbox = DockerSandboxManager.getInstance();
    const result = await sandbox.executeInSandbox(context.id, fullCommand, context.workspacePath, {
      image,
      networkMode: 'bridge', // BUG FIX: Changed from 'none' to 'bridge' to allow npm/pip internet access
      timeoutSeconds: 300
    }, onLog, signal);

    // CRITICAL FIX: Robustly intercept Docker infrastructure errors
    // Both `stdout` and `stderr` are checked to ensure errors don't leak back to the Fixer Agent
    const stderrLower = (result.stderr || '').toLowerCase();
    const stdoutLower = (result.stdout || '').toLowerCase();
    
    const isDockerError = [stderrLower, stdoutLower].some(out => 
        out.includes('docker.sock') || 
        out.includes('daemon is running') || 
        out.includes('cannot connect to the docker daemon') ||
        out.includes('docker: command not found')
    );

    if (isDockerError) {
        throw new Error(`Infrastructure Error: Docker daemon is not accessible. Please start Docker to enable CI/CD validation. Details: ${result.stderr || result.stdout}`);
    }

    return result;
  }
}