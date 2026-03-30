import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PmOutput, ArchitectOutput } from './schemas.js';
import { logger } from './logger.js';

const execFileAsync = promisify(execFile);

export interface RunContext {
  id: string;
  projectName: string;
  gitRepo: string | undefined;
  originalPrompt: string;
  pmOutput?: PmOutput;
  architectOutput?: ArchitectOutput;
  selectedStoryIndex?: number;
  selectedResolutionIndex?: number;
  currentIteration: number;
  activeAttemptId: string;
  maxIterations: number;
  workspacePath: string;
  userRevisions: {
    pm: string[];
    architect: string[];
    fixer: string[];
  };
  systemLogs: {
    reviewer: any[]; 
    cicd: any[]; 
  };
  executionLogs: string[];
  lastBuildCmds?: { entrypointCmd?: string; installCmd?: string; files: string[] };
  testsAuthored?: boolean;
  lastStep?: string;
  memory: Record<string, any>;
  txManager?: any; 
}

export async function createWorkspace(runId: string, gitRepo?: string): Promise<string> {
  const wsPath = path.join(process.cwd(), 'workspaces', runId);
  if (!existsSync(wsPath)) {
    // BUG FIX: Migrated from sync blocking to Promises
    await fs.mkdir(wsPath, { recursive: true });
  }
  const branchName = `agent-feature/${runId}`;
  
  if (gitRepo) {
    // BUG FIX: Basic security validation to prevent flag injection on the command line
    if (gitRepo.startsWith('-')) throw new Error("Invalid git repo URL format");

    logger.info(`Cloning repository ${gitRepo} into ${wsPath}...`);
    try {
      // BUG FIX: Migrated to execFile to eradicate Command Injection vulnerabilities and increased maxBuffer
      await execFileAsync('git', ['clone', gitRepo, '.'], { cwd: wsPath, maxBuffer: 10 * 1024 * 1024 });
      await execFileAsync('git', ['config', 'user.email', 'agent@orchestrator.local'], { cwd: wsPath });
      await execFileAsync('git', ['config', 'user.name', 'Orchestrator Agent'], { cwd: wsPath });
      await execFileAsync('git', ['checkout', '-b', branchName], { cwd: wsPath });
    } catch (err: any) {
      logger.error(`Failed to clone or branch ${gitRepo}. Error: ${err.message}`);
      await fs.rm(wsPath, { recursive: true, force: true });
      throw new Error(`Git clone failed: ${err.message}`);
    }
  } else {
    logger.info(`Initializing fresh git repository in ${wsPath}...`);
    await initializeFreshRepo(wsPath, branchName);
  }
  return wsPath;
}

async function initializeFreshRepo(wsPath: string, branchName: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: wsPath });
  await execFileAsync('git', ['config', 'user.email', 'agent@orchestrator.local'], { cwd: wsPath });
  await execFileAsync('git', ['config', 'user.name', 'Orchestrator Agent'], { cwd: wsPath });
  await execFileAsync('git', ['commit', '--allow-empty', '-m', 'Initial commit'], { cwd: wsPath });
  await execFileAsync('git', ['checkout', '-b', branchName], { cwd: wsPath });
}

export async function deleteWorkspace(runId: string): Promise<void> {
  const wsPath = path.join(process.cwd(), 'workspaces', runId);
  if (existsSync(wsPath)) {
    logger.info(`Deleting workspace ${wsPath}...`);
    await fs.rm(wsPath, { recursive: true, force: true });
  }
}

export async function cleanupOrphanedWorkspaces(knownRunIds: string[]): Promise<void> {
  const workspacesRoot = path.join(process.cwd(), 'workspaces');
  if (!existsSync(workspacesRoot)) return;
  try {
    const entries = await fs.readdir(workspacesRoot, { withFileTypes: true });
    const now = Date.now();
    const GRACE_PERIOD_MS = 5 * 60 * 1000;
    
    for (const entry of entries) {
      // BUG FIX: Ensures the system doesn't accidentally wipe generic directories (like .git or user backups)
      if (!entry.name.startsWith('run-')) continue;
      
      const fullPath = path.join(workspacesRoot, entry.name);
      const stat = await fs.stat(fullPath);
      const isOrphaned = !knownRunIds.includes(entry.name);
      const isOldEnough = (now - stat.mtimeMs) > GRACE_PERIOD_MS;

      if (entry.isDirectory() && isOrphaned && isOldEnough) {
        logger.info(`[Memory] Deleting orphaned workspace: ${entry.name}`);
        await fs.rm(fullPath, { recursive: true, force: true });
      }
    }
  } catch (err: any) {
    logger.warn(`[Memory] Workspace cleanup failed (non-fatal): ${err.message}`);
  }
}

export async function getLatestCommitHash(wsPath: string): Promise<string> {
  const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: wsPath });
  return stdout.trim();
}