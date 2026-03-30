import fs from 'node:fs';
import crypto, { randomUUID } from 'node:crypto';
import { AuditLogger } from './audit.js';
import type { AuditLogEntry } from './audit.js';
import { db } from './db.js';
import { getLatestCommitHash } from './memory.js';
import { DockerSandboxManager } from '../sandbox/docker.js';
import { logger } from './logger.js';

export class TransactionManager {
  private baseDir: string;
  private runId: string;
  public auditLogger: AuditLogger;

  constructor(baseDir: string, runId: string) {
    this.baseDir = baseDir;
    this.runId = runId;
    this.auditLogger = new AuditLogger();
  }

  // BUG FIX: Eliminated String Concatenation and maxBuffer constraints 
  // ensuring protection against OS Command Injection and buffer crashes
  private async execGitWithRetry(args: string[], retries = 3, delayMs = 500): Promise<string> {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    for (let i = 0; i < retries; i++) {
      try {
        const { stdout } = await execFileAsync('git', args, { cwd: this.baseDir, maxBuffer: 10 * 1024 * 1024 });
        return stdout;
      } catch (e: any) {
        const errMsg = e.stderr?.toString() || e.message || '';
        if (errMsg.includes('index.lock') && i < retries - 1) {
          logger.warn(`[TransactionManager] Git lock contention. Retrying in ${delayMs}ms...`);
          await new Promise(res => setTimeout(res, delayMs));
          continue;
        }
        throw e;
      }
    }
    return '';
  }

  public static async rehydrate(data: any, baseDir: string, runId: string): Promise<TransactionManager> {
    const tx = new TransactionManager(baseDir, runId);
    return tx;
  }

  public getMemory(scope: string) {
    return {
      get: async (key: string) => undefined,
      set: async (key: string, value: any) => {}
    };
  }

  public async logAction(
    role: string,
    summary: string,
    stateContext: any,
    action?: 'APPROVED' | 'REJECTED' | 'REVISED',
    artifacts: string[] = [],
    stepName?: string
  ): Promise<string> {
    const timestamp = Date.now();
    const sanitizedStepName = (stepName || `step-${timestamp}`).toLowerCase().replace(/[^a-z0-9]/g, '-');
    const stepId = `${this.runId}-${sanitizedStepName}`;
    const run = await db.run.findUnique({ where: { id: this.runId } });
    if (!run) {
      logger.error(`[TransactionManager] Run ${this.runId} not found.`);
      return stepId;
    }

    try {
      if (!fs.existsSync(this.baseDir)) {
        logger.warn(`[TransactionManager] Cannot take snapshot: workspace ${this.baseDir} no longer exists.`);
        return stepId;
      }
      await this.execGitWithRetry(['add', '.']);
      await this.execGitWithRetry(['commit', '--allow-empty', '-m', `Auto-commit: ${stepId}`]);
      await this.execGitWithRetry(['tag', '-f', stepId]);
      
      const latestHash = await getLatestCommitHash(this.baseDir);

      await db.run.update({
        where: { id: this.runId },
        data: { latestCommitHash: latestHash }
      });
    } catch (e: any) {
      const errorMsg = e.stderr?.toString() || e.message;
      logger.error(`[TransactionManager] Git snapshot failed for ${stepId}: ${errorMsg}`);

      await this.auditLogger.log({
        stepId: `error-${Date.now()}`,
        runId: this.runId,
        timestamp: Date.now(),
        agentRole: 'SYSTEM',
        actionSummary: `CRITICAL: Git snapshot failed for ${stepId}: ${errorMsg}`,
        artifactsModified: [],
        userAction: undefined
      }).catch(err => logger.error(`Failed to log critical error to audit: ${err.message}`));

      if (errorMsg.includes('index.lock')) {
        throw new Error(`Git lock contention during snapshot: ${errorMsg}`);
      }
    }

    const { txManager, ...safeContext } = stateContext;

    try {
      const run = await db.run.findUnique({ where: { id: this.runId }, select: { currentStep: true } });
      if (run) {
        (safeContext as any).currentStep = run.currentStep;
      }
    } catch { /* non-fatal */ }

    try {
      await db.runSnapshot.upsert({
        where: { stepId },
        update: { context: safeContext },
        create: {
          runId: this.runId,
          stepId,
          context: safeContext
        }
      });
    } catch (err: any) {
      logger.error(`Snapshot failed for ${stepId}: ${err.message}`);
    }

    const entry: AuditLogEntry = {
      stepId,
      runId: this.runId,
      timestamp,
      agentRole: role,
      actionSummary: summary,
      artifactsModified: artifacts,
      userAction: action
    };

    try {
      await this.auditLogger.log(entry);
    } catch (err: any) {
      logger.error(`Audit log failed for ${stepId}: ${err.message}`);
    }

    return stepId;

  }

  public async rollbackToStep(stepId: string): Promise<any> {
    logger.info(`[TransactionManager] Rolling back to ${stepId}...`);
    const newAttemptId = randomUUID();

    try {
      await DockerSandboxManager.getInstance().killContainersForRun(this.runId);
    } catch (e: any) {
      logger.error(`[Rollback] Failed to kill containers: ${e.message}`);
    }

    try {
      if (fs.existsSync(this.baseDir)) {
        await this.execGitWithRetry(['reset', '--hard', stepId]);
        await this.execGitWithRetry(['clean', '-fdx']);
      }
    } catch (e: any) {
      logger.error(`Git rollback failed: ${e.stderr?.toString() || e.message}`);
    }

    const snap = await db.runSnapshot.findUnique({ where: { stepId } });
    if (!snap) throw new Error(`Snapshot ${stepId} not found.`);

    await this.auditLogger.truncateAfter(this.runId, stepId);

    const context: any = snap.context;

    const restoredFsmState = context.currentStep || 'idle';
    const xstateSnapshot = {
      status: 'active',
      output: undefined,
      error: undefined,
      historyValue: {},
      value: restoredFsmState,
      context: { ...context },
      tags: [],
      children: {}
    };

    await db.run.update({
      where: { id: this.runId },
      data: {
        currentStep: restoredFsmState,
        latestCommitHash: await getLatestCommitHash(this.baseDir),
        activeAttemptId: newAttemptId,
        errorMessage: null,
        lastSnapshot: JSON.stringify(xstateSnapshot)
      }
    });

    await this.auditLogger.log({
      stepId: `rollback-${Date.now()}`,
      runId: this.runId,
      timestamp: Date.now(),
      agentRole: 'SYSTEM',
      actionSummary: `Rollback to ${stepId} successful. New Attempt ID: ${newAttemptId}`,
      userAction: 'REVISED',
      artifactsModified: []
    });

    return context;

  }

  public async startTransaction(): Promise<void> {
    const latestHash = await getLatestCommitHash(this.baseDir);
    await db.run.update({
      where: { id: this.runId },
      data: { baseCommitHash: latestHash, latestCommitHash: latestHash }
    });
  }

  public async commitTransaction(): Promise<void> {
    const branchName = `agent-feature/${this.runId}`;
    try {
      let defaultBranch = 'main';
      try {
        const branchesOutput = await this.execGitWithRetry(['branch', '--list']);
        const branches = branchesOutput.trim().split('\n').map(b => b.trim().replace(/^\* \s*/, ''));
        const candidate = branches.find(b => b !== branchName);
        if (candidate) defaultBranch = candidate;
      } catch { /* Fallback to 'main' */ }
      
      await this.execGitWithRetry(['checkout', defaultBranch]);
      await this.execGitWithRetry(['merge', '--no-ff', branchName, '-m', `Merge ${branchName} into ${defaultBranch}`]);
      await this.execGitWithRetry(['branch', '-d', branchName]);
      logger.info(`[TransactionManager] Merged ${branchName} into ${defaultBranch} and deleted feature branch.`);
    } catch (e: any) {
      if (e.code === 'ENOENT' || !fs.existsSync(this.baseDir)) {
        logger.warn(`[TransactionManager] Branch merge skipped: workspace ${this.baseDir} no longer exists.`);
      } else {
        logger.error(`[TransactionManager] Branch merge failed (non-fatal): ${e.stderr?.toString() || e.message}`);
      }
    }

  }

  public async abortTransaction(): Promise<void> {
    const branchName = `agent-feature/${this.runId}`;
    try {
      if (fs.existsSync(this.baseDir)) {
        await this.execGitWithRetry(['reset', '--hard']);
        await this.execGitWithRetry(['clean', '-fdx']);
        logger.info(`[TransactionManager] Workspace reset for ${this.runId}.`);
      }
      try {
        if (fs.existsSync(this.baseDir)) {
          let defaultBranch = 'main';
          const branchesOutput = await this.execGitWithRetry(['branch', '--list']);
          const branches = branchesOutput.trim().split('\n').map(b => b.trim().replace(/^\* \s*/, ''));
          const candidate = branches.find(b => b !== branchName);
          if (candidate) defaultBranch = candidate;

          await this.execGitWithRetry(['checkout', defaultBranch]);
          await this.execGitWithRetry(['branch', '-D', branchName]);
          logger.info(`[TransactionManager] Deleted feature branch ${branchName}.`);
        }
      } catch {
        // Feature branch deletion is non-fatal
      }
    } catch (e: any) {
      if (e.code === 'ENOENT' || !fs.existsSync(this.baseDir)) {
        logger.warn(`[TransactionManager] Abort reset skipped: workspace ${this.baseDir} no longer exists.`);
      } else {
        logger.error(`[TransactionManager] Abort reset failed: ${e.stderr?.toString() || e.message}`);
      }
    }

  }
}