import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import type { PmOutput, ArchitectOutput } from './schemas.js';
import { logger } from './logger.js';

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
  // Phase 1: Segmented History Logging
  userRevisions: {
    pm: string[];
    architect: string[];
    fixer: string[];
  };
  systemLogs: {
    reviewer: any[]; // Stores ReviewFaultSchema items
    cicd: any[]; // Stores CiCdResultSchema items
  };
  executionLogs: string[];
  lastBuildCmds?: { entrypointCmd?: string; installCmd?: string; files: string[] };
  testsAuthored?: boolean;
  lastStep?: string;
  memory: Record<string, any>;
  txManager?: any; // Cast dynamically
}

export function createWorkspace(runId: string, gitRepo?: string): string {
  const wsPath = path.join(process.cwd(), 'workspaces', runId);
  if (!fs.existsSync(wsPath)) {
    fs.mkdirSync(wsPath, { recursive: true });
  }
  const branchName = `agent-feature/${runId}`;
  if (gitRepo) {
    logger.info(`Cloning repository ${gitRepo} into ${wsPath}...`);
    try {
      execSync(`git clone ${gitRepo} .`, { cwd: wsPath, stdio: 'pipe' });
      execSync(`git config user.email "agent@orchestrator.local"`, { cwd: wsPath, stdio: 'pipe' });
      execSync(`git config user.name "Orchestrator Agent"`, { cwd: wsPath, stdio: 'pipe' });
      execSync(`git checkout -b ${branchName}`, { cwd: wsPath, stdio: 'pipe' });
    } catch (err: any) {
      logger.error(`Failed to clone or branch ${gitRepo}. Error: ${err.message}`);
      fs.rmSync(wsPath, { recursive: true, force: true });
      throw new Error(`Git clone failed: ${err.message}`);
    }
  } else {
    logger.info(`Initializing fresh git repository in ${wsPath}...`);
    initializeFreshRepo(wsPath, branchName);
  }
  return wsPath;
}

function initializeFreshRepo(wsPath: string, branchName: string) {
  execSync(`git init`, { cwd: wsPath, stdio: 'pipe' });
  execSync(`git config user.email "agent@orchestrator.local"`, { cwd: wsPath, stdio: 'pipe' });
  execSync(`git config user.name "Orchestrator Agent"`, { cwd: wsPath, stdio: 'pipe' });
  execSync(`git commit --allow-empty -m "Initial commit"`, { cwd: wsPath, stdio: 'pipe' });
  execSync(`git checkout -b ${branchName}`, { cwd: wsPath, stdio: 'pipe' });
}

export function deleteWorkspace(runId: string): void {
  const wsPath = path.join(process.cwd(), 'workspaces', runId);
  if (fs.existsSync(wsPath)) {
    logger.info(`Deleting workspace ${wsPath}...`);
    fs.rmSync(wsPath, { recursive: true, force: true });
  }
}

export function cleanupOrphanedWorkspaces(knownRunIds: string[]): void {
  const workspacesRoot = path.join(process.cwd(), 'workspaces');
  if (!fs.existsSync(workspacesRoot)) return;
  try {
    const entries = fs.readdirSync(workspacesRoot, { withFileTypes: true });
    const now = Date.now();
    const GRACE_PERIOD_MS = 5 * 60 * 1000;
    for (const entry of entries) {
      const fullPath = path.join(workspacesRoot, entry.name);
      const stat = fs.statSync(fullPath);
      const isOrphaned = !knownRunIds.includes(entry.name);
      const isOldEnough = (now - stat.mtimeMs) > GRACE_PERIOD_MS;

      if (entry.isDirectory() && isOrphaned && isOldEnough) {
        logger.info(`[Memory] Deleting orphaned workspace: ${entry.name}`);
        fs.rmSync(fullPath, { recursive: true, force: true });
      }
    }
  } catch (err: any) {
    logger.warn(`[Memory] Workspace cleanup failed (non-fatal): ${err.message}`);
  }
}

export function getLatestCommitHash(wsPath: string): string {
  return execSync(`git rev-parse HEAD`, { cwd: wsPath }).toString().trim();
}
