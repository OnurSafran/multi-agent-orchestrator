import { setup, assign, fromPromise } from 'xstate';
import crypto from 'crypto';
import type { RunContext } from './memory.js';
import { TransactionManager } from './transaction.js';

export const agentMachine = setup({
  types: {
    context: {} as RunContext,
    input: {} as { prompt: string; projectName: string; gitRepo: string | undefined; runId: string; workspacePath: string; maxIterations?: number },
    events: {} as
      | { type: 'START_RUN'; prompt: string; projectName: string; gitRepo?: string; runId: string; workspacePath: string }
      | { type: 'ANALYSIS_DONE'; pmOutput?: any }
      | { type: 'PM_DONE'; pmOutput: any }
      | { type: 'USER_APPROVED'; feedback?: string[]; storyIndex?: number; resolutionIndex?: number }
      | { type: 'USER_REJECTED'; reason?: string; tweak?: string }
      | { type: 'USER_REVISED'; tweak: string }
      | { type: 'ARCHITECT_DONE'; architectOutput: any }
      | { type: 'CONFLICT_DETECTED'; architectOutput: any }
      | { type: 'DEVELOPER_DONE'; entrypointCmd?: string; installCmd?: string; files: string[] }
      | { type: 'REVIEW_PASS' }
      | { type: 'REVIEW_FAIL'; feedback: string; issues?: Array<{ file: string; line?: number; error: string; severity: string }> }
      | { type: 'TEST_AUTHORED'; files: string[]; entrypointCmd?: string; installCmd?: string }
      | { type: 'EXECUTION_SUCCESS' }
      | { type: 'EXECUTION_FAIL'; feedback: string; ciCdLogs?: { agent: string; exit_code: number; status: string; stdout: string; stderr: string } }
      | { type: 'FIXER_DONE'; files: string[]; entrypointCmd?: string; installCmd?: string }
      | { type: 'USER_INTERVENTION_PROVIDED'; guidance: string }
      | { type: 'ROLLBACK_TO_STEP'; stepId: string }
      | { type: 'CANCEL_RUN' }
      | { type: 'RETRY_RUN'; stepId?: string }
      | { type: 'CRITICAL_ERROR' }
  },
  guards: {
    canRetry: ({ context }) => context.currentIteration < context.maxIterations - 1,
    needsTestAuthoring: ({ context }) => !context.testsAuthored
  },
  actions: {
    incrementIteration: assign({
      currentIteration: ({ context }) => context.currentIteration + 1
    }),
    updateAttemptId: assign({
      activeAttemptId: () => crypto.randomUUID()
    }),
    saveFeedback: assign({
      systemLogs: ({ context, event }) => {
        const logs = { ...context.systemLogs };
        if (event.type === 'EXECUTION_FAIL') {
          const payload = event.ciCdLogs || { error: event.feedback };
          logs.cicd = [...logs.cicd, payload];
          if (logs.cicd.length > 10) logs.cicd = logs.cicd.slice(-10);
        }
        if (event.type === 'REVIEW_FAIL') {
          const issues = event.issues || [{ error: event.feedback }];
          logs.reviewer = [...logs.reviewer, ...issues];
        }
        return logs;
      }
    }),
    saveTweak: assign({
      userRevisions: ({ context, event }) => {
        const revs = {
          pm: [...(context.userRevisions?.pm || [])],
          architect: [...(context.userRevisions?.architect || [])],
          fixer: [...(context.userRevisions?.fixer || [])]
        };
        let entry = '';
        if (event.type === 'USER_REVISED') {
          const lastOutput = context.lastStep === 'awaiting_pm_approval' ? context.pmOutput : context.architectOutput;
          const solutionText = lastOutput ? JSON.stringify(lastOutput, null, 2) : 'No previous output recorded';
          entry = `[Proposed Solution]\n${solutionText}\n\n[User Revision Prompt]\n${event.tweak}`;
        } else if (event.type === 'USER_INTERVENTION_PROVIDED') {
          entry = `User Intervention: ${event.guidance}`;
        } else if (event.type === 'USER_REJECTED' && event.tweak) {
          entry = `User Rejection Feedback: ${event.tweak}`;
        }

        if (entry) {
          if (context.lastStep === 'awaiting_pm_approval' || context.lastStep === 'pm') {
            revs.pm.push(entry);
          } else if (context.lastStep === 'awaiting_architect_approval' || context.lastStep === 'awaiting_migration_approval' || context.lastStep === 'architect') {
            revs.architect.push(entry);
          } else if (context.lastStep === 'awaiting_user_intervention' || context.lastStep === 'fixer') {
            revs.fixer.push(entry);
          }
        }
        return revs;
      }
    }),
    resetForPivot: assign({
      userRevisions: ({ context }) => context.userRevisions,
      systemLogs: ({ context }) => context.systemLogs,
      pmOutput: () => undefined,
      selectedStoryIndex: () => undefined
    }),
    clearResolution: assign({
      selectedResolutionIndex: () => undefined
    }),
    resetIteration: assign({
      currentIteration: () => 0
    }),
    initContext: assign({
      originalPrompt: ({ event }) => event.type === 'START_RUN' ? event.prompt : '',
      projectName: ({ event }) => event.type === 'START_RUN' ? event.projectName : '',
      gitRepo: ({ event }) => event.type === 'START_RUN' ? event.gitRepo : undefined,
      id: ({ event }) => event.type === 'START_RUN' ? event.runId : '',
      workspacePath: ({ event }) => event.type === 'START_RUN' ? event.workspacePath : '',
      activeAttemptId: () => crypto.randomUUID(),
      currentIteration: () => 0,
      userRevisions: () => ({ pm: [], architect: [], fixer: [] }),
      systemLogs: () => ({ reviewer: [], cicd: [] }),
      executionLogs: () => [],
      testsAuthored: () => false,
      txManager: ({ event }) => {
        if (event.type === 'START_RUN') {
          return new TransactionManager(event.workspacePath, event.runId);
        }
        return undefined as any;
      }
    }),
    savePmOutput: assign({
      pmOutput: ({ context, event }) => (event.type === 'PM_DONE' || event.type === 'ANALYSIS_DONE') ? event.pmOutput : context.pmOutput
    }),
    saveArchitectOutput: assign({
      architectOutput: ({ context, event }) => (event.type === 'ARCHITECT_DONE' || event.type === 'CONFLICT_DETECTED') ? event.architectOutput : context.architectOutput
    }),
    saveBuildCmds: assign({
      lastBuildCmds: ({ event }) => {
        if (event.type === 'DEVELOPER_DONE') {
          const res: any = { files: event.files };
          if (event.entrypointCmd !== undefined) res.entrypointCmd = event.entrypointCmd;
          if (event.installCmd !== undefined) res.installCmd = event.installCmd;
          return res;
        }
        return undefined;
      }
    }),
    saveFixFiles: assign({
      lastBuildCmds: ({ context, event }) => {
        if (event.type === 'FIXER_DONE') {
          const existingFiles = context.lastBuildCmds?.files || [];
          const mergedFilesMap = new Map<string, any>();
          
          // BUG FIX: Avoid mutating file arrays via UUID overrides. If elements are string array types 
          // or missing filepaths, drop them instead of mapping to a generic UUID which duplicates data keys
          existingFiles.forEach((f: any) => {
             if (!f) return;
             const key = typeof f === 'string' ? f : f.filepath;
             if (key) mergedFilesMap.set(key, f);
          });
          
          event.files.forEach((f: any) => {
             if (!f) return;
             const key = typeof f === 'string' ? f : f.filepath;
             if (key) mergedFilesMap.set(key, f);
          });

          const res: any = {
            ...context.lastBuildCmds,
            files: Array.from(mergedFilesMap.values())
          };
          if (event.entrypointCmd !== undefined) res.entrypointCmd = event.entrypointCmd;
          if (event.installCmd !== undefined) res.installCmd = event.installCmd;
          return res;
        }
        return context.lastBuildCmds;
      }
    }),
    clearReviewIssues: assign({
      systemLogs: ({ context }) => ({ ...context.systemLogs, reviewer: [] })
    }),
    clearCiCdLogs: assign({
      systemLogs: ({ context }) => ({ ...context.systemLogs, cicd: [] })
    }),
    saveTestFiles: assign({
      lastBuildCmds: ({ context, event }) => {
        if (event.type === 'TEST_AUTHORED') {
          const existingFiles = context.lastBuildCmds?.files || [];
          const mergedFilesMap = new Map<string, any>();
          
          existingFiles.forEach((f: any) => {
             if (!f) return;
             const key = typeof f === 'string' ? f : f.filepath;
             if (key) mergedFilesMap.set(key, f);
          });
          
          event.files.forEach((f: any) => {
             if (!f) return;
             const key = typeof f === 'string' ? f : f.filepath;
             if (key) mergedFilesMap.set(key, f);
          });

          const res: any = {
            ...context.lastBuildCmds,
            files: Array.from(mergedFilesMap.values())
          };
          if (event.entrypointCmd !== undefined) res.entrypointCmd = event.entrypointCmd;
          if (event.installCmd !== undefined) res.installCmd = event.installCmd;
          return res;
        }
        return context.lastBuildCmds;
      }
    }),
    markTestsAuthored: assign({
      testsAuthored: () => true
    }),
    saveSelection: assign({
      selectedStoryIndex: ({ context, event }) =>
        (event.type === 'USER_APPROVED' && event.storyIndex !== undefined ? event.storyIndex : context.selectedStoryIndex),
      selectedResolutionIndex: ({ context, event }) =>
        (event.type === 'USER_APPROVED' && event.resolutionIndex !== undefined ? event.resolutionIndex : context.selectedResolutionIndex)
    })
  },
  actors: {
    doRollback: fromPromise(async ({ input }: { input: { stepId: string; txManager: any } }) => {
      if (!input.txManager) throw new Error("No TX manager");
      return await input.txManager.rollbackToStep(input.stepId);
    })
  },
  delays: {}
}).createMachine({
  id: 'multiAgentOrchestrator',
  initial: 'idle',
  on: {
    ROLLBACK_TO_STEP: { target: '#restoring_rollback' },
    CANCEL_RUN: { target: '#cancelled' },
    CRITICAL_ERROR: { target: '#failed' },
    RETRY_RUN: [
      { guard: ({ event }) => event.type === 'RETRY_RUN' && !!event.stepId, target: '#restoring_rollback' },
      { target: '#decide_retry', actions: ['updateAttemptId'] }
    ]
  },
  context: ({ input }) => ({
    id: input?.runId ?? '',
    projectName: input?.projectName ?? 'untitled',
    gitRepo: input?.gitRepo ?? undefined,
    originalPrompt: input?.prompt ?? '',
    workspacePath: input?.workspacePath ?? '',
    currentIteration: 0,
    activeAttemptId: '',
    maxIterations: input?.maxIterations ?? 5,
    userRevisions: { pm: [], architect: [], fixer: [] },
    systemLogs: { reviewer: [], cicd: [] },
    executionLogs: [],
    memory: {},
    txManager: undefined as any
  } as RunContext),
  states: {
    decide_retry: {
      id: 'decide_retry',
      always: [
        { guard: ({ context }) => context.lastStep === 'repository_analyzer', target: 'repository_analyzer' },
        { guard: ({ context }) => context.lastStep === 'pm', target: 'pm' },
        { guard: ({ context }) => context.lastStep === 'awaiting_pm_approval', target: 'awaiting_pm_approval' },
        { guard: ({ context }) => context.lastStep === 'architect', target: 'architect' },
        { guard: ({ context }) => context.lastStep === 'awaiting_migration_approval', target: 'awaiting_migration_approval' },
        { guard: ({ context }) => context.lastStep === 'awaiting_architect_approval', target: 'awaiting_architect_approval' },
        { guard: ({ context }) => context.lastStep === 'developer', target: 'developer' },
        { guard: ({ context }) => context.lastStep === 'reviewer', target: 'reviewer' },
        { guard: ({ context }) => context.lastStep === 'tester', target: 'tester' },
        { guard: ({ context }) => context.lastStep === 'ci_cd_executor', target: 'ci_cd_executor' },
        { guard: ({ context }) => context.lastStep === 'fixer', target: 'fixer' },
        { guard: ({ context }) => context.lastStep === 'awaiting_user_intervention', target: 'awaiting_user_intervention' },
        { guard: ({ context }) => !!context.gitRepo, target: 'repository_analyzer' },
        { target: 'pm' }
      ]
    },
    restoring_rollback: {
      id: 'restoring_rollback',
      invoke: {
        src: 'doRollback',
        input: ({ context, event }) => {
          let targetStepId = '';
          if (event.type === 'ROLLBACK_TO_STEP') targetStepId = event.stepId;
          if (event.type === 'RETRY_RUN' && event.stepId) targetStepId = event.stepId;
          
          return {
            stepId: targetStepId,
            txManager: context.txManager
          };
        },
        onDone: {
          target: '#idle',
          actions: assign(({ context, event }) => {
            return {
              ...event.output,
              txManager: context.txManager,
              activeAttemptId: crypto.randomUUID()
            };
          })
        },
        onError: {
          target: '#failed'
        }
      }
    },
    idle: {
      id: 'idle',
      on: {
        START_RUN: [
          { guard: ({ event }) => !!event.gitRepo, target: 'repository_analyzer', actions: 'initContext' },
          { target: 'pm', actions: 'initContext' }
        ]
      }
    },
    repository_analyzer: {
      entry: assign({ lastStep: () => 'repository_analyzer' }),
      on: {
        ANALYSIS_DONE: { target: 'pm', actions: ['savePmOutput', 'updateAttemptId'] }
      }
    },
    pm: {
      entry: assign({ lastStep: () => 'pm' }),
      on: {
        PM_DONE: { target: 'awaiting_pm_approval', actions: ['savePmOutput', 'updateAttemptId'] }
      }
    },
    awaiting_pm_approval: {
      entry: assign({ lastStep: () => 'awaiting_pm_approval' }),
      on: {
        USER_APPROVED: { target: 'architect', actions: ['saveSelection', 'updateAttemptId'] },
        USER_REVISED: { target: 'pm', actions: ['saveTweak', 'updateAttemptId'] },
        USER_REJECTED: { target: 'pm', actions: ['resetForPivot', 'updateAttemptId'] }
      }
    },
    architect: {
      entry: assign({ lastStep: () => 'architect' }),
      on: {
        ARCHITECT_DONE: { target: 'awaiting_architect_approval', actions: ['saveArchitectOutput', 'updateAttemptId'] },
        CONFLICT_DETECTED: { target: 'awaiting_migration_approval', actions: ['saveArchitectOutput', 'updateAttemptId'] }
      }
    },
    awaiting_migration_approval: {
      entry: assign({ lastStep: () => 'awaiting_migration_approval' }),
      on: {
        USER_APPROVED: { target: 'architect', actions: ['saveSelection', 'updateAttemptId'] },
        USER_REVISED: { target: 'architect', actions: ['saveTweak', 'clearResolution', 'updateAttemptId'] }
      }
    },
    awaiting_architect_approval: {
      entry: assign({ lastStep: () => 'awaiting_architect_approval' }),
      on: {
        USER_APPROVED: { target: 'developer', actions: ['updateAttemptId'] },
        USER_REVISED: { target: 'architect', actions: ['saveTweak', 'updateAttemptId'] },
        USER_REJECTED: { target: 'architect', actions: ['saveTweak', 'updateAttemptId'] }
      }
    },
    developer: {
      entry: assign({ lastStep: () => 'developer' }),
      on: {
        DEVELOPER_DONE: { target: 'reviewer', actions: ['saveBuildCmds', 'updateAttemptId'] }
      }
    },
    reviewer: {
      entry: assign({ lastStep: () => 'reviewer' }),
      on: {
        REVIEW_PASS: [
          { guard: 'needsTestAuthoring', target: 'tester', actions: ['clearReviewIssues', 'clearCiCdLogs', 'updateAttemptId'] },
          { target: 'ci_cd_executor', actions: ['clearReviewIssues', 'clearCiCdLogs', 'updateAttemptId'] }
        ],
        REVIEW_FAIL: { target: 'fixer', actions: ['saveFeedback', 'updateAttemptId'] }
      }
    },
    tester: {
      entry: assign({ lastStep: () => 'tester' }),
      on: {
        TEST_AUTHORED: { target: 'ci_cd_executor', actions: ['saveTestFiles', 'markTestsAuthored', 'updateAttemptId'] }
      }
    },
    ci_cd_executor: {
      entry: assign({ lastStep: () => 'ci_cd_executor' }),
      on: {
        EXECUTION_SUCCESS: { target: 'done', actions: ['clearCiCdLogs', 'clearReviewIssues'] },
        EXECUTION_FAIL: { target: 'fixer', actions: ['saveFeedback', 'updateAttemptId'] }
      }
    },
    fixer: {
      entry: assign({ lastStep: () => 'fixer' }),
      on: {
        FIXER_DONE: [
          { guard: 'canRetry', target: 'reviewer', actions: ['incrementIteration', 'saveFixFiles', 'updateAttemptId'] },
          { target: 'awaiting_user_intervention', actions: 'updateAttemptId' }
        ]
      }
    },
    awaiting_user_intervention: {
      entry: assign({ lastStep: () => 'awaiting_user_intervention' }),
      on: {
        USER_INTERVENTION_PROVIDED: { target: 'fixer', actions: ['resetIteration', 'saveTweak', 'updateAttemptId'] },
        USER_REJECTED: { target: 'cancelled' }
      }
    },
    cancelled: { id: 'cancelled' },
    failed: { id: 'failed' },
    done: { id: 'done' }
  }
});