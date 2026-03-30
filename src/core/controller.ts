import { createActor } from 'xstate';
import { Server } from 'socket.io';
import { AgentFactory } from './factory.js';
import { agentMachine } from './orchestrator.js';
import { writeToWorkspace } from './tools.js';
import { db } from './db.js';
import { AuditLogger } from './audit.js';
import { TransactionManager } from './transaction.js';
import { Prisma } from '@prisma/client';
import { getLatestCommitHash } from './memory.js';
import chalk from 'chalk';
import { logger } from './logger.js';

export type HitlHandler = (type: string, data: any) => Promise<any>;

export class WorkflowController {
  public actor: ReturnType<typeof createActor>; 
  private io: Server;
  private runId: string;
  private hitlHandler?: HitlHandler | undefined;
  private prevState: string = '';
  private prevAttemptId: string = '';
  private abortController: AbortController | null = null;
  private isRestarting: boolean = false;
  private subscription: { unsubscribe: () => void } | null = null;

  constructor(actor: ReturnType<typeof createActor>, io: Server, runId: string, hitlHandler?: HitlHandler | undefined) {
    this.actor = actor;
    this.io = io;
    this.runId = runId;
    this.hitlHandler = hitlHandler;
    this.prevState = '';
    this.prevAttemptId = '';
  }

  public send(event: any) {
    if (this.actor) {
      this.actor.send(event);
    }
  }

  private mapStatus(stateValue: string): string {
    if (stateValue === 'done') return 'done';
    if (stateValue === 'cancelled') return 'cancelled';
    if (stateValue === 'failed') return 'failed';
    if (stateValue.startsWith('awaiting_')) return 'awaiting_input';
    return 'running';
  }
  
  // BUG FIX: Provides a method to explicitly force evaluation of the current state 
  // bypassing state-transition guard checks to un-deadlock resumed server runs
  public forceProcessCurrentState() {
      const state = this.actor.getSnapshot();
      this.processState(state.value as string, state.context, '', this.abortController?.signal);
  }

  public start() {
    if (this.isRestarting) return;
    this.subscription = this.actor.subscribe(async (state) => {
      const { context } = state;
      
      if (state.value === this.prevState && context.activeAttemptId === this.prevAttemptId) return;
      
      const oldState = this.prevState;
      this.prevState = state.value as string;
      this.prevAttemptId = context.activeAttemptId;

      if (state.value === 'idle' && oldState === 'restoring_rollback') {
        await this.handleRollbackComplete(context);
        return;
      }

      if (this.abortController) {
          this.abortController.abort();
          this.abortController = null;
      }

      const statesToAbort = ['done', 'failed', 'cancelled', 'idle'];
      if (!statesToAbort.includes(state.value as string)) {
          this.abortController = new AbortController();
      }
      const currentSignal = this.abortController?.signal;

      const status = this.mapStatus(state.value as string);
      
      try {
        const snapshot = this.actor.getPersistedSnapshot() as any;
        const safeContext = { ...snapshot.context };
        delete (safeContext as any).txManager;

        await db.run.update({
          where: { id: this.runId },
          data: { 
            status, 
            currentStep: state.value as string,
            activeAttemptId: context.activeAttemptId,
            lastSnapshot: JSON.stringify({ ...snapshot, context: safeContext }),
            ...(oldState.startsWith('awaiting_') ? { hitlPayload: Prisma.DbNull } : {})
          }
        });

        this.io.to('dashboard').emit('RUNS_UPDATED', { 
          id: this.runId, 
          status, 
          currentStep: state.value,
          updatedAt: new Date()
        });
      } catch (err) {
        logger.error(`Failed to update DB/Dashboard for ${this.runId}: ${err instanceof Error ? err.message : String(err)}`);
      }

      const { txManager: _tx, ...safeSocketContext } = context;
      this.io.to(this.runId).emit('FSM_STATE_CHANGED', { state: state.value, context: safeSocketContext });

      try {
        await this.processState(state.value as string, context, oldState, currentSignal);
      } catch (err: any) {
        if (err.name === 'AbortError' || (err instanceof Error && err.name === 'AbortError')) {
           logger.info(`[${this.runId}] Aborted in state ${state.value}`);
           return;
        }
        await this.handleError(state.value as string, err, context);
      }
    });

    this.actor.start();
  }

  public stop() {
    if (this.subscription) {
      this.subscription.unsubscribe();
      this.subscription = null;
    }
    this.actor.stop();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private async logAndEmit(role: string, summary: string, context: any, artifacts: string[] = [], stepId?: string) {
    if (stepId) {
      this.io.to(this.runId).emit('AUDIT_LOG_ENTRY', {
        stepId,
        runId: this.runId,
        timestamp: Date.now(),
        agentRole: role,
        actionSummary: summary,
        artifactsModified: artifacts
      });
    }
    logger.info(`[${role}] ${summary}`, { runId: this.runId });
  }

  private async handleRollbackComplete(context: any) {
    this.isRestarting = true;
    try {
      logger.info(`[${this.runId}] Re-initializing actor from restored snapshot...`);
      
      this.stop();

      const run = await db.run.findUnique({ where: { id: this.runId } });
      if (!run?.lastSnapshot) throw new Error("No snapshot found after rollback.");

      const snapshotRaw = run.lastSnapshot as any;
      const snapshot = typeof snapshotRaw === 'string' ? JSON.parse(snapshotRaw) : snapshotRaw;
      
      const txManager = await TransactionManager.rehydrate(null, context.workspacePath, this.runId);
      snapshot.context.txManager = txManager;

      this.actor = createActor(agentMachine, {
        snapshot,
        input: {
          prompt: context.originalPrompt ?? '',
          projectName: context.projectName ?? '',
          gitRepo: context.gitRepo,
          runId: this.runId,
          workspacePath: context.workspacePath ?? ''
        }
      });

      this.prevState = '';
      this.prevAttemptId = '';
      this.isRestarting = false;
      this.start();
      
      const auditLogger = new AuditLogger();
      const history = await auditLogger.getHistory(this.runId);
      this.io.to(this.runId).emit('AUDIT_LOG_HISTORY', { runId: this.runId, history });
      
      const { txManager: _tx, ...safeSocketContext } = this.actor.getSnapshot().context;
      this.io.to(this.runId).emit('FSM_STATE_CHANGED', { state: this.actor.getSnapshot().value, context: safeSocketContext });
    } catch (err: any) {
      this.isRestarting = false;
      logger.error(`Failed to resume actor after rollback: ${err.message}`);
      this.handleError('restoring_rollback', err, context);
    }
  }
  
  private buildPmProposedSummary(context: any, pmOutput: any): string {
    const numStories = pmOutput?.stories?.length || 0;
    const themes = pmOutput?.stories?.map((s: any) => s.title).join(', ') || 'None';
    const originalPrompt = context.originalPrompt || '';
    const promptSnippet = originalPrompt.length > 50 ? originalPrompt.substring(0, 50) + '...' : originalPrompt;
    return `Pm proposed ${numStories} stories. Themes: ${themes}. Initial Prompt: "${promptSnippet}"`;
  }

  private buildStorySelectedSummary(story: any): string {
    const description = story.description || '';
    const descSnippet = description.length > 100 ? description.substring(0, 100) + '...' : description;
    return `Story Selected: "${story.title}". ${descSnippet}`;
  }

  private buildArchProposedSummary(archOutput: any): string {
    const stack = archOutput?.techStack?.join(', ') || 'standard stack';
    let summary = `Architecture proposed tech stack: ${stack}.`;
    if (archOutput?.conflict_detected && archOutput?.conflict_resolutions) {
      summary += ` Resolving ${archOutput.conflict_resolutions.length} conflicts.`;
    }
    return summary;
  }

  private async processState(stateValue: string, context: any, oldState: string = '', signal?: AbortSignal) {
    const actorSnapshot = () => this.actor.getSnapshot().value;
    const isStale = () => {
        const currentAttemptId = (this.actor.getSnapshot().context as any).activeAttemptId;
        const stale = currentAttemptId !== context.activeAttemptId;
        if (stale) logger.warn(`Drop Policy: Stale attempt dropped in state ${stateValue}`, { runId: this.runId });
        return stale;
    };
    
    let txManager = context.txManager;
    if (!txManager || !(txManager instanceof TransactionManager)) {
      txManager = await TransactionManager.rehydrate(txManager, context.workspacePath, this.runId);
    }

    if (!signal) {
        if (!this.abortController) this.abortController = new AbortController();
        signal = this.abortController.signal;
    }

    switch (stateValue) {
      case 'repository_analyzer':
        if (txManager) await txManager.startTransaction().catch((err: any) => logger.error(`startTransaction failed: ${err.message}`));
        await this.logAndEmit('SYSTEM', 'Analyzing repository structure...', context);
        const analyzer = AgentFactory.create('repository_analyzer');
        const analysisResult = await analyzer.execute(context, signal);
        if (!isStale() && actorSnapshot() === 'repository_analyzer') {
            if (txManager) {
              await txManager.logAction('SYSTEM', 'Repository analysis complete', context, undefined, [], 'analysis-done').catch((err: any) => logger.error(`logAction (analysis-done) failed: ${err.message}`));
            }
            this.actor.send({ type: 'ANALYSIS_DONE', pmOutput: analysisResult });
        }
        break;

      case 'pm':
        if (txManager && oldState === 'idle') {
          await txManager.startTransaction().catch((err: any) => logger.error(`startTransaction failed: ${err.message}`));
        }
        
        if (txManager) {
          await txManager.logAction('SYSTEM', `Pm started on stories for project: ${context.projectName}`, context, undefined, [], 'pm-start').catch((err: any) => logger.error(`logAction (pm-start) failed: ${err.message}`));
        }

        await this.logAndEmit('SYSTEM', 'PM Agent is generating user stories...', context);

        const pmAgent = AgentFactory.create('pm');
        const pmOutput = await pmAgent.execute(context, signal);
        if (!isStale() && actorSnapshot() === 'pm') {
          if (txManager) {
            const summary = this.buildPmProposedSummary(context, pmOutput);
            await txManager.logAction('SYSTEM', summary, context, undefined, [], 'pm-done').catch((err: any) => logger.error(`logAction (pm-done) failed: ${err.message}`));
          }
          this.actor.send({ type: 'PM_DONE', pmOutput });
        }
        break;

      case 'awaiting_pm_approval':
        {
          const payload = { type: 'PM_APPROVAL', stories: context.pmOutput?.stories };
          await db.run.update({ where: { id: this.runId }, data: { hitlPayload: JSON.stringify(payload) } });
          await this.logAndEmit('SYSTEM', 'Awaiting PM Approval for user stories', context);
          this.io.to(this.runId).emit('HITL_REQUIRED', payload);
          
          if (this.hitlHandler) {
            const decision = await this.hitlHandler('PM_APPROVAL', context.pmOutput);
            if (isStale()) return;
            if (decision.type === 'APPROVED') {
              if (txManager && context.pmOutput?.stories?.[decision.storyIndex]) {
                const story = context.pmOutput.stories[decision.storyIndex];
                const summary = this.buildStorySelectedSummary(story);
                await txManager.logAction('USER', summary, context, 'APPROVED').catch((err: any) => logger.error(`logAction (APPROVED story) failed: ${err.message}`));
              }
              this.actor.send({ type: 'USER_APPROVED', storyIndex: decision.storyIndex });
            }
            else if (decision.type === 'REVISED') {
              if (txManager) {
                await txManager.logAction('USER', `User wanted revise: "${decision.tweak}"`, context, 'REVISED').catch((err: any) => logger.error(`logAction (USER_REVISED pm) failed: ${err.message}`));
              }
              this.actor.send({ type: 'USER_REVISED', tweak: decision.tweak });
            }
            else {
              this.actor.send({ type: 'USER_REJECTED' });
            }
          }
        }
        break;

      case 'architect':
        if (txManager) {
          // BUG FIX: Unsafe Array Access - safely checked `context.pmOutput.stories`
          const storyTitle = context.selectedStoryIndex !== undefined && context.pmOutput?.stories?.[context.selectedStoryIndex]
            ? context.pmOutput.stories[context.selectedStoryIndex].title 
            : context.projectName;
          await txManager.logAction('SYSTEM', `Architecture started for: "${storyTitle}"`, context, undefined, [], 'arch-start').catch((err: any) => logger.error(`logAction (arch-start) failed: ${err.message}`));
        }

        await this.logAndEmit('SYSTEM', 'Architect Agent is designing the system...', context);
        const archAgent = AgentFactory.create('architect');
        const archOutput = await archAgent.execute(context, signal);
        if (isStale()) return;
        if (actorSnapshot() === 'architect') {
          if (txManager) {
            const summary = this.buildArchProposedSummary(archOutput);
            await txManager.logAction('SYSTEM', summary, context, undefined, [], 'arch-done').catch((err: any) => logger.error(`logAction (arch-done) failed: ${err.message}`));
          }

          if (archOutput.conflict_detected) {
              this.actor.send({ type: 'CONFLICT_DETECTED', architectOutput: archOutput });
          } else {
              this.actor.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput });
          }
        }
        break;

      case 'awaiting_migration_approval':
        {
            const payload = { type: 'MIGRATION_APPROVAL', conflict_resolutions: context.architectOutput?.conflict_resolutions };
            await db.run.update({ where: { id: this.runId }, data: { hitlPayload: JSON.stringify(payload) } });
            await this.logAndEmit('SYSTEM', 'Awaiting Migration Approval', context);
            this.io.to(this.runId).emit('HITL_REQUIRED', payload);
            if (this.hitlHandler) {
                const decision = await this.hitlHandler('MIGRATION_APPROVAL', context.architectOutput);
                if (isStale()) return;
                
                if (decision.type === 'APPROVED') {
                  if (txManager) {
                    await txManager.logAction('USER', 'Migration path approved.', context, 'APPROVED').catch((err: any) => logger.error(`logAction (APPROVED migration) failed: ${err.message}`));
                  }
                  this.actor.send({ type: 'USER_APPROVED', resolutionIndex: decision.resolutionIndex });
                } else {
                  if (txManager) {
                    await txManager.logAction('USER', `User wanted revise: "${decision.tweak}"`, context, 'REVISED').catch((err: any) => logger.error(`logAction (USER_REVISED migration) failed: ${err.message}`));
                  }
                  this.actor.send({ type: 'USER_REVISED', tweak: decision.tweak });
                }
            }
        }
        break;

      case 'awaiting_architect_approval':
        {
          const payload = { type: 'ARCHITECT_APPROVAL', architectOutput: context.architectOutput };
          await db.run.update({ where: { id: this.runId }, data: { hitlPayload: JSON.stringify(payload) } });
          await this.logAndEmit('SYSTEM', 'Awaiting Architect Approval for design', context);
          this.io.to(this.runId).emit('HITL_REQUIRED', payload);
          
          if (this.hitlHandler) {
            const approved = await this.hitlHandler('ARCHITECT_APPROVAL', context.architectOutput);
            if (isStale()) return;
            if (approved === true || approved?.type === 'APPROVED') {
              if (txManager) {
                const stackSummary = context.architectOutput?.techStack?.join(', ') || 'standard stack';
                await txManager.logAction('USER', `Architecture proposed tech stack approved: ${stackSummary}`, context, 'APPROVED').catch((err: any) => logger.error(`logAction (APPROVED design) failed: ${err.message}`));
              }
              await db.projectMemory.upsert({
                where: { projectName: context.projectName },
                update: {
                  techStack: context.architectOutput?.techStack || [],
                  globalRules: { lastApprovedAt: new Date().toISOString() }
                },
                create: {
                  projectName: context.projectName,
                  techStack: context.architectOutput?.techStack || [],
                  globalRules: { lastApprovedAt: new Date().toISOString() }
                }
              }).catch((err: any) => logger.error(`Failed to update ProjectMemory: ${err.message}`));
              
              this.actor.send({ type: 'USER_APPROVED' });
            } else if (typeof approved === 'object' && (approved.type === 'REJECTED' || approved.type === 'REVISED')) {
              const tweakText = approved.tweak || approved.feedback || 'No feedback provided';
              
              if (txManager) {
                await txManager.logAction('USER', `User wanted revise: "${tweakText}"`, context, 'REVISED').catch((err: any) => logger.error(`logAction (USER_REVISED arch) failed: ${err.message}`));
              }

              this.actor.send({ type: approved.type === 'REVISED' ? 'USER_REVISED' : 'USER_REJECTED', tweak: tweakText });
            } else {
              this.actor.send({ type: 'USER_REJECTED' });
            }
          }
        }
        break;

      case 'developer':
        await this.logAndEmit('SYSTEM', 'Developer Agent is writing code...', context);
        const devAgent = AgentFactory.create('developer');
        const devOutput = await devAgent.execute(context, signal);
        
        if (isStale() || actorSnapshot() !== 'developer') return;

        for (const file of devOutput.files) {
          writeToWorkspace(context.workspacePath, file.filepath, file.content);
        }
        let devStepId: string | undefined;
        if (txManager) {
          devStepId = await txManager.logAction(
            'DEVELOPER',
            `Wrote ${devOutput.files.length} files to workspace.`,
            context,
            undefined,
            devOutput.files.map((f: any) => f.filepath),
            'developer-done'
          );
        }
        await this.logAndEmit('DEVELOPER', `Wrote ${devOutput.files.length} files to workspace`, context, devOutput.files.map((f: any) => f.filepath), devStepId);
        
        const devPayload: any = { 
          type: 'DEVELOPER_DONE', 
          files: devOutput.files.map((f: any) => f.filepath)
        };
        if (devOutput.entrypointCmd !== undefined) devPayload.entrypointCmd = devOutput.entrypointCmd;
        if (devOutput.installCmd !== undefined) devPayload.installCmd = devOutput.installCmd;
        this.actor.send(devPayload);
        break;

      case 'reviewer':
        await this.logAndEmit('SYSTEM', 'Reviewer Agent is analyzing code...', context);
        const reviewerAgent = AgentFactory.create('reviewer');
        const review = await reviewerAgent.execute(context, signal);
        
        if (isStale() || actorSnapshot() !== 'reviewer') return;

        if (review.valid) {
          await this.logAndEmit('REVIEWER', 'Review Passed: Code logic is sound.', context);
          this.actor.send({ type: 'REVIEW_PASS' });
        } else {
          await this.logAndEmit('REVIEWER', `Review Failed: ${review.feedback}`, context);
          this.actor.send({ type: 'REVIEW_FAIL', feedback: review.feedback, issues: review.issues });
        }
        break;

      case 'tester':
        await this.logAndEmit('SYSTEM', 'Tester Agent is authoring tests...', context);
        const testerAgent = AgentFactory.create('tester');
        const testOutput = await testerAgent.execute(context, signal);
        
        if (isStale() || actorSnapshot() !== 'tester') return;

        for (const file of testOutput.files) {
            writeToWorkspace(context.workspacePath, file.filepath, file.content);
        }
        let testerStepId: string | undefined;
        if (txManager) {
          testerStepId = await txManager.logAction(
            'TESTER',
            `Authored ${testOutput.files.length} test files.`,
            context,
            undefined,
            testOutput.files.map((f: any) => f.filepath),
            'tester-done'
          );
        }
        await this.logAndEmit('TESTER', `Authored ${testOutput.files.length} test files.`, context, testOutput.files.map((f: any) => f.filepath), testerStepId);
        
        const testPayload: any = { 
          type: 'TEST_AUTHORED', 
          files: testOutput.files.map((f: any) => f.filepath) 
        };
        if (testOutput.entrypointCmd !== undefined) testPayload.entrypointCmd = testOutput.entrypointCmd;
        if (testOutput.installCmd !== undefined) testPayload.installCmd = testOutput.installCmd;
        
        this.actor.send(testPayload);
        break;

      case 'ci_cd_executor':
        await this.logAndEmit('SYSTEM', 'Executing CI/CD validation in sandbox...', context);
        const executor = AgentFactory.create('ci_cd_executor');
        const execResult = await executor.execute(context, signal, (chunk) => {
          this.io.to(this.runId).emit('TERMINAL_STREAM', { data: chunk });
        });
        
        if (isStale() || actorSnapshot() !== 'ci_cd_executor') return;

        this.io.to(this.runId).emit('TERMINAL_OUTPUT', execResult);

        if (execResult.exit_code === 0) {
          await this.logAndEmit('SYSTEM', 'CI/CD Validation Passed.', context);
          this.actor.send({ type: 'EXECUTION_SUCCESS' });
        } else {
          await this.logAndEmit('SYSTEM', `CI/CD Validation Failed (exit ${execResult.exit_code}): ${execResult.stderr || 'Check logs'}`, context);
          this.actor.send({ type: 'EXECUTION_FAIL', feedback: `${execResult.stdout}\n${execResult.stderr}`, ciCdLogs: execResult });
        }
        break;

      case 'fixer':
        await this.logAndEmit('SYSTEM', 'Fixer Agent is applying targeted patches...', context);
        const fixerAgent = AgentFactory.create('fixer');
        const fixerOutput = await fixerAgent.execute(context, signal);
        
        if (isStale() || actorSnapshot() !== 'fixer') return;

        for (const file of fixerOutput.files) {
          writeToWorkspace(context.workspacePath, file.filepath, file.content);
        }
        let fixerStepId: string | undefined;
        if (txManager) {
          fixerStepId = await txManager.logAction(
            'FIXER',
            `Fixed ${fixerOutput.files.length} files.`,
            context,
            undefined,
            fixerOutput.files.map((f: any) => f.filepath),
            'fixer-done'
          );
        }
        try {
          const newHash = await getLatestCommitHash(context.workspacePath);
          await db.run.update({ where: { id: this.runId }, data: { latestCommitHash: newHash } });
        } catch (e: any) {
          logger.error(`[Fixer] Failed to update latestCommitHash: ${e.message}`);
        }
        await this.logAndEmit('FIXER', `Fixed ${fixerOutput.files.length} files.`, context, fixerOutput.files.map((f: any) => f.filepath), fixerStepId);
        
        const fixPayload: any = { 
          type: 'FIXER_DONE', 
          files: fixerOutput.files.map((f: any) => f.filepath) 
        };
        if (fixerOutput.entrypointCmd !== undefined) fixPayload.entrypointCmd = fixerOutput.entrypointCmd;
        if (fixerOutput.installCmd !== undefined) fixPayload.installCmd = fixerOutput.installCmd;

        this.actor.send(fixPayload);
        break;

      case 'awaiting_user_intervention':
        {
          const payload = { type: 'USER_INTERVENTION', message: "Max retries exceeded. Please provide guidance." };
          await db.run.update({ where: { id: this.runId }, data: { hitlPayload: JSON.stringify(payload) } });
          await this.logAndEmit('SYSTEM', 'Awaiting User Intervention', context);
          this.io.to(this.runId).emit('HITL_REQUIRED', payload);
          
          if (this.hitlHandler) {
            const guidance = await this.hitlHandler('USER_INTERVENTION', context);
            if (isStale()) return;
            if (guidance === 'abort') {
              this.actor.send({ type: 'USER_REJECTED' });
            } else {
              if (txManager) {
                  await txManager.logAction('USER', `User wanted revise: "${guidance}"`, context, 'REVISED').catch((err: any) => logger.error(`logAction (USER_REVISED intervention) failed: ${err.message}`));
              }
              this.actor.send({ type: 'USER_INTERVENTION_PROVIDED', guidance });
            }
          }
        }
        break;

      case 'failed':
        await this.logAndEmit('SYSTEM', 'Workflow failed. Re-try or Rollback required.', context);
        break;

      case 'done':
        if (txManager) {
          await txManager.commitTransaction().catch((err: any) =>
            logger.error(`[${this.runId}] commitTransaction failed: ${err.message}`));
        }
        await this.logAndEmit('SYSTEM', `Workflow Complete!`, context);
        this.io.to(this.runId).emit('WORKFLOW_COMPLETE', { workspacePath: context.workspacePath });
        break;
      
      case 'cancelled':
        if (txManager) {
          await txManager.abortTransaction().catch((err: any) =>
            logger.error(`[${this.runId}] abortTransaction failed: ${err.message}`));
        }
        await this.logAndEmit('SYSTEM', `Workflow Cancelled.`, context);
        break;
    }
  }

  private async handleError(stateValue: string, err: any, context: any) {
    logger.error(`Error in state ${stateValue}: ${err.message}`, { runId: this.runId });
    const run = await db.run.findUnique({ where: { id: this.runId } }).catch(() => null);
    if (!run) return;

    await this.logAndEmit('SYSTEM', `Critical Error in ${stateValue}: ${err.message}`, context).catch(() => {});
    this.io.to(this.runId).emit('ERROR', { message: err.message });
    
    await db.run.update({ where: { id: this.runId }, data: { status: 'failed', errorMessage: err.message } }).catch(() => {});
    this.actor.send({ type: 'CRITICAL_ERROR' });
  }
}