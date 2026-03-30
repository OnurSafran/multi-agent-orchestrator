import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import cors from 'cors';
import fs from 'node:fs';
import chalk from 'chalk';
import { createActor } from 'xstate';
import { agentMachine } from './core/orchestrator.js';
import { db } from './core/db.js';
import type { BuilderOutput } from './core/schemas.js';
import { AuditLogger } from './core/audit.js';
import { getWorkspaceContext, listWorkspaceFiles, getGitDiff, listWorkspaceFilesAtStep, readWorkspaceFileAtStep } from './core/tools.js';
import { createWorkspace, deleteWorkspace, cleanupOrphanedWorkspaces } from './core/memory.js';
import { WorkflowController } from './core/controller.js';
import { DockerSandboxManager } from './sandbox/docker.js';
import { logger } from './core/logger.js';
import { TransactionManager } from './core/transaction.js';

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' }
});

const activeRuns = new Map<string, { actor: ReturnType<typeof createActor>, controller: WorkflowController }>();

const PORT = process.env.PORT || 3001;

app.get('/api/runs', async (req, res) => {
  try {
    const runs = await db.run.findMany({
      orderBy: { updatedAt: 'desc' }
    });
    res.json(runs);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/runs/:runId', async (req, res) => {
  const { runId } = req.params;
  if (!/^run-[a-z0-9-]+$/.test(runId)) {
    return res.status(400).json({ error: 'Invalid Run ID format' });
  }

  try {
    const run = await db.run.findUnique({
      where: { id: runId },
      include: { auditLogs: true }
    });
    if (!run) return res.status(404).json({ error: 'Run not found' });
    res.json(run);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/runs/:runId/diff', async (req, res) => {
  const { runId } = req.params;
  if (!/^run-[a-z0-9-]+$/.test(runId)) {
    return res.status(400).json({ error: 'Invalid Run ID format' });
  }

  try {
    const run = await db.run.findUnique({ where: { id: runId } });
    if (!run) return res.status(404).json({ error: 'Run not found' });
    const diff = getGitDiff(run.workspacePath);
    res.json({ diff });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/runs/:runId/history/:stepId/files', async (req, res) => {
  const { runId, stepId } = req.params;
  
  if (!/^run-[a-z0-9-]+$/.test(runId)) {
    return res.status(400).json({ error: 'Invalid Run ID format' });
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(stepId)) {
    return res.status(400).json({ error: 'Invalid Step ID format' });
  }

  try {
    const run = await db.run.findUnique({ where: { id: runId } });
    if (!run) return res.status(404).json({ error: 'Run not found' });
    const files = listWorkspaceFilesAtStep(run.workspacePath, stepId);
    res.json({ files });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// CRITICAL BUG FIX: Bypassing path-to-regexp string parser entirely.
// Express 5 (path-to-regexp v8) introduced heavy breaking changes to string route parsing.
// Using a native RegExp guarantees support across all versions without throwing PathError.
app.get(/^\/api\/runs\/([^\/]+)\/history\/([^\/]+)\/files\/(.*)$/, async (req, res) => {
  // Support both array-based index params (RegExp standard) and named capture groups if supported.
  const runId = req.params.runId || req.params[0];
  const stepId = req.params.stepId || req.params[1];
  const filepathRaw = req.params.filepath || req.params[2];
  const filepath = Array.isArray(filepathRaw) ? filepathRaw.join('/') : filepathRaw;

  if (!filepath) {
    return res.status(400).json({ error: 'Filepath is required' });
  }

  if (!/^run-[a-z0-9-]+$/.test(runId)) {
    return res.status(400).json({ error: 'Invalid Run ID format' });
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(stepId)) {
    return res.status(400).json({ error: 'Invalid Step ID format' });
  }

  try {
    const run = await db.run.findUnique({ where: { id: runId } });
    if (!run) return res.status(404).json({ error: 'Run not found' });
    const content = readWorkspaceFileAtStep(run.workspacePath, stepId, decodeURIComponent(filepath as string));
    res.json({ content });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

io.on('connection', (socket) => {
  logger.info(`[Socket.IO] Client connected: ${socket.id}`);

  socket.on('JOIN_DASHBOARD', () => {
    socket.join('dashboard');
    logger.debug(`[Socket.IO] ${socket.id} joined dashboard`);
  });

  socket.on('LEAVE_DASHBOARD', () => {
    socket.leave('dashboard');
    logger.debug(`[Socket.IO] ${socket.id} left dashboard`);
  });

  socket.on('ATTACH_RUN', async (data) => {
    const { runId } = data;
    if (!runId) return;
    socket.join(runId);
    logger.debug(`[Socket.IO] ${socket.id} attached to ${runId}`);

    try {
      const run = await db.run.findUnique({ where: { id: runId } });
      if (run) {
        socket.emit('FSM_STATE_CHANGED', { 
           state: run.currentStep, 
           context: run.context 
        });

        if (run.hitlPayload) {
          socket.emit('HITL_REQUIRED', JSON.parse(run.hitlPayload as string));
        }

        const auditLogger = new AuditLogger();
        const history = await auditLogger.getHistory(runId);
        socket.emit('AUDIT_LOG_HISTORY', { runId, history });

        const files = listWorkspaceFiles(run.workspacePath);
        socket.emit('WORKSPACE_SYNC', { runId, files });
      }
    } catch (err) {
      logger.error(`Failed to attach to run: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  socket.on('DETACH_RUN', (data) => {
    const { runId } = data;
    if (runId) socket.leave(runId);
  });

  socket.on('START_RUN', async (data) => {
    const { prompt, projectName, gitRepo } = data;
    if (!prompt || !projectName) {
      socket.emit('ERROR', { message: 'Prompt and Project Name are required.' });
      return;
    }

    const safeProjectName = projectName.replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase();
    const runId = `run-${safeProjectName}-${Date.now()}`;
    
    try {
      const workspacePath = createWorkspace(runId, gitRepo);
      await db.run.create({
        data: {
          id: runId,
          projectName,
          originalPrompt: prompt,
          gitRepo: gitRepo || null,
          workspacePath,
          status: 'running',
          currentStep: 'idle',
          context: {}
        }
      });

      socket.join(runId);
      io.to('dashboard').emit('RUNS_UPDATED', { 
        id: runId, 
        projectName, 
        originalPrompt: prompt,
        status: 'running', 
        currentStep: 'idle' 
      });

      const actor = createActor(agentMachine, {
        input: {
          prompt,
          projectName,
          gitRepo,
          runId,
          workspacePath
        }
      });

      const existing = activeRuns.get(runId);
      if (existing) {
        existing.controller.stop();
      }

      const controller = new WorkflowController(actor, io, runId);
      controller.start();
      activeRuns.set(runId, { actor, controller });

      controller.send({ type: 'START_RUN', prompt, projectName, gitRepo, runId, workspacePath });
      socket.emit('WORKSPACE_CREATED', { runId, workspacePath });
      
    } catch (err: any) {
      socket.emit('ERROR', { message: err.message });
    }
  });

  socket.on('CANCEL_RUN', (data) => {
    const { runId } = data;
    const active = activeRuns.get(runId);
    if (active?.controller) {
      active.controller.send({ type: 'CANCEL_RUN' });
    }
  });
  
  socket.on('DELETE_RUN', async (data) => {
    const { runId } = data;
    if (!runId) return;

    try {
      logger.warn(`[DELETE] Deleting run ${runId}...`);
      
      const active = activeRuns.get(runId);
      if (active) {
        active.controller.stop();
        activeRuns.delete(runId);
      }

      try {
        await DockerSandboxManager.getInstance().killContainersForRun(runId);
      } catch { /* non-fatal */ }

      await db.run.delete({
        where: { id: runId }
      });

      deleteWorkspace(runId);

      io.to('dashboard').emit('RUN_DELETED', { runId });
      io.to(runId).emit('RUN_DELETED', { runId });

      logger.info(`[DELETE] Successfully deleted run ${runId}`);
    } catch (err: any) {
      logger.error(`[DELETE] Failed to delete run ${runId}: ${err.message}`);
      socket.emit('ERROR', { message: `Failed to delete project: ${err.message}` });
    }
  });

  socket.on('GET_AUDIT_LOGS', async (data) => {
    const { runId } = data;
    if (!runId) return;
    const auditLogger = new AuditLogger();
    const history = await auditLogger.getHistory(runId);
    socket.emit('AUDIT_LOG_HISTORY', { runId, history });
  });

  socket.on('USER_APPROVED', (data) => {
    const active = activeRuns.get(data.runId);
    if (active?.controller) active.controller.send({ type: 'USER_APPROVED', ...data });
  });

  socket.on('USER_REJECTED', (data) => {
    const active = activeRuns.get(data.runId);
    if (active?.controller) active.controller.send({ type: 'USER_REJECTED', tweak: data.tweak, reason: data.reason });
  });

  socket.on('USER_REVISED', (data) => {
    const active = activeRuns.get(data.runId);
    if (active?.controller) active.controller.send({ type: 'USER_REVISED', tweak: data.tweak });
  });

  socket.on('USER_INTERVENTION_PROVIDED', (data) => {
    const active = activeRuns.get(data.runId);
    if (active?.controller) {
      const guidance = data?.guidance || '';
      if (guidance === 'abort') {
        active.controller.send({ type: 'USER_REJECTED' });
      } else {
        active.controller.send({ type: 'USER_INTERVENTION_PROVIDED', guidance });
      }
    }
  });

  socket.on('ROLLBACK_TO_STEP', (data) => {
    const { runId, stepId } = data;
    if (!runId || !stepId) return;
    const active = activeRuns.get(runId);
    if (active?.controller) {
      logger.info(`[Socket.IO] ROLLBACK_TO_STEP: ${runId} → ${stepId}`);
      active.controller.send({ type: 'ROLLBACK_TO_STEP', stepId } as any);
    }
  });

  socket.on('RETRY_RUN', async (data) => {
    const { runId, stepId } = data;
    const run = await db.run.findUnique({ where: { id: runId } });
    if (!run) return;

    await db.run.update({
      where: { id: runId },
      data: { status: 'running', errorMessage: null }
    });

    const snapshot = (run as any).lastSnapshot ? JSON.parse((run as any).lastSnapshot) : undefined;
    
    if (snapshot) {
      if (snapshot.context) {
        snapshot.context.txManager = await TransactionManager.rehydrate(null, run.workspacePath, run.id);
      }
      
      // CRITICAL BUG FIX 1: Revive the actor. If the snapshot was saved in a final state 
      // ('cancelled', 'failed'), XState marks it as 'done', meaning it will permanently 
      // ignore the upcoming RETRY_RUN event.
      snapshot.status = 'active';

      // CRITICAL BUG FIX 2: Prevent destructive loops. If we boot an actor with a 'cancelled' 
      // state, the controller's on-boot subscription immediately runs `processState('cancelled')`
      // which triggers an abortTransaction (wiping the workspace) and re-emits 'cancelled' 
      // to the frontend before RETRY_RUN can process.
      if (['cancelled', 'failed', 'done'].includes(snapshot.value)) {
        snapshot.value = 'idle';
      }
    }

    const actor = createActor(agentMachine, { 
      snapshot,
      input: {
        prompt: run.originalPrompt,
        projectName: run.projectName,
        gitRepo: run.gitRepo ?? undefined,
        runId: run.id,
        workspacePath: run.workspacePath
      }
    });
    
    const existing = activeRuns.get(runId);
    if (existing) {
      existing.controller.stop();
    }

    const controller = new WorkflowController(actor, io, runId);
    controller.start();
    activeRuns.set(runId, { actor, controller });
    socket.join(runId);

    if (!snapshot) {
      const startEvent: any = { 
        type: 'START_RUN', 
        prompt: run.originalPrompt, 
        projectName: run.projectName, 
        runId: run.id, 
        workspacePath: run.workspacePath 
      };
      if (run.gitRepo) startEvent.gitRepo = run.gitRepo;
      controller.send(startEvent);
    } else {
      controller.send({ type: 'RETRY_RUN', stepId });
    }
  });

  socket.on('disconnect', () => {
    logger.info(`[Socket.IO] Client disconnected: ${socket.id}`);
  });
});

async function resumeActiveRuns() {
  const activeStatuses = ['running', 'awaiting_input'];
  try {
    const runs = await db.run.findMany({
      where: { status: { in: activeStatuses } }
    });

    for (const run of runs) {
      logger.info(`[Resume] Resuming run ${run.id} (${run.currentStep})...`);
      const snapshot = (run as any).lastSnapshot ? JSON.parse((run as any).lastSnapshot) : undefined;
      
      if (snapshot && snapshot.context) {
        snapshot.context.txManager = await TransactionManager.rehydrate(null, run.workspacePath, run.id);
      }

      const actor = createActor(agentMachine, { 
        snapshot,
        input: {
          prompt: run.originalPrompt,
          projectName: run.projectName,
          gitRepo: run.gitRepo ?? undefined,
          runId: run.id,
          workspacePath: run.workspacePath
        }
      });

      const existing = activeRuns.get(run.id);
      if (existing) {
        existing.controller.stop();
      }

      const controller = new WorkflowController(actor, io, run.id);
      controller.start();
      activeRuns.set(run.id, { actor, controller });

      if (!snapshot) {
        const startEvent: any = { 
          type: 'START_RUN', 
          prompt: run.originalPrompt, 
          projectName: run.projectName, 
          runId: run.id, 
          workspacePath: run.workspacePath 
        };
        if (run.gitRepo) startEvent.gitRepo = run.gitRepo;
        controller.send(startEvent);
      }
    }
  } catch (err: any) {
    logger.error(`Failed to resume active runs: ${err.message}`);
  }
}

httpServer.listen(PORT, async () => {
  logger.info(`Orchestrator WebSocket Server running on http://localhost:${PORT}`);
  
  try {
    DockerSandboxManager.cleanupAllOrphanedContainers();
    
    const allRuns = await db.run.findMany({ select: { id: true } });
    const allRunIds = allRuns.map((r: { id: string }) => r.id);
    
    cleanupOrphanedWorkspaces(allRunIds);
    
  } catch (err: any) {
    logger.warn(`[Startup] Resource cleanup failed: ${err.message}`);
  }

  await resumeActiveRuns();
});