import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkflowController } from '@/core/controller.js';
import { createActor } from 'xstate';
import { agentMachine } from '@/core/orchestrator.js';
import { Server } from 'socket.io';
import { AgentFactory } from '@/core/factory.js';
import { TransactionManager } from '@/core/transaction.js';
import * as fs from 'node:fs';

vi.mock('@/core/db.js', () => ({
  db: {
    run: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'test-run', lastSnapshot: '{}' })
    }
  }
}));

vi.mock('@/core/audit.js', () => {
  return {
    AuditLogger: class {
      log = vi.fn().mockResolvedValue({});
      getHistory = vi.fn().mockResolvedValue([]);
      truncateAfter = vi.fn().mockResolvedValue({});
    }
  };
});

vi.mock('@/core/transaction.js', () => ({
  TransactionManager: class {
    constructor() {}
    static rehydrate = vi.fn().mockImplementation(() => new (TransactionManager as any)());
    startTransaction = vi.fn().mockResolvedValue(undefined);
    logAction = vi.fn().mockResolvedValue('test-step-id');
    abortTransaction = vi.fn().mockResolvedValue(undefined);
    commitTransaction = vi.fn().mockResolvedValue(undefined);
    auditLogger = { log: vi.fn(), getHistory: vi.fn(), truncateAfter: vi.fn() };
  }
}));

// Use vi.hoisted to ensure mockAgent is defined before AgentFactory mock
const { mockAgent } = vi.hoisted(() => ({
  mockAgent: {
    execute: vi.fn().mockImplementation(async () => {
      return new Promise(() => {}); // Wait forever
    })
  }
}));

vi.mock('@/core/factory.js', () => ({
  AgentFactory: {
    create: vi.fn().mockReturnValue(mockAgent)
  }
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    readFileSync: vi.fn().mockReturnValue(''),
    readdirSync: vi.fn().mockReturnValue([]),
    default: {
      ...actual,
      existsSync: vi.fn().mockReturnValue(true),
      mkdirSync: vi.fn(),
      writeFileSync: vi.fn(),
      readFileSync: vi.fn().mockReturnValue(''),
      readdirSync: vi.fn().mockReturnValue([])
    }
  };
});

vi.mock('../../src/core/memory.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/core/memory.js')>();
  return {
    ...actual,
    createWorkspace: vi.fn().mockReturnValue('/tmp/test-ws'),
    deleteWorkspace: vi.fn()
  };
});

// Mock AbortController to capture signals
const abortSpies: any[] = [];
let originalAbortController: any;

class MockAbortController {
  signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), onabort: null };
  abort = vi.fn().mockImplementation(() => {
    this.signal.aborted = true;
    // Notify listeners if any (though we check aborted property typically)
  });
  constructor() {
    abortSpies.push(this);
  }
}

const testInput = {
  prompt: 'test',
  projectName: 'test',
  runId: 'test-run',
  workspacePath: '/tmp',
  gitRepo: undefined
};

describe('WorkflowController Lifecycle', () => {
  let mockIo: any;

  beforeEach(() => {
    vi.clearAllMocks();
    abortSpies.length = 0;
    mockIo = {
      to: vi.fn().mockReturnThis(),
      emit: vi.fn()
    } as any;
    // Inject mock AbortController
    originalAbortController = global.AbortController;
    global.AbortController = MockAbortController as any;
  });

  afterEach(() => {
    global.AbortController = originalAbortController;
  });

  it('should stop actor and abort internal operations on stop()', async () => {
    const actor = createActor(agentMachine, { input: testInput });
    const controller = new WorkflowController(actor, mockIo as any as Server, 'test-run');
    
    controller.start();
    controller.stop();
    
    expect(actor.getSnapshot().status).toBe('stopped');
  });

  it('should abort current operations when state changes', async () => {
     const actor = createActor(agentMachine, { input: testInput });
     const controller = new WorkflowController(actor, mockIo as any as Server, 'test-run');
     
     controller.start();
     
     // 1. Initial transition to 'pm'
     actor.send({ type: 'START_RUN', prompt: 'test', projectName: 'test', runId: 'test-run', workspacePath: '/tmp' });
     
     // Wait for AC to be created for 'pm'
     await vi.waitFor(() => expect(abortSpies.length).toBeGreaterThan(0));
     const pmAC = abortSpies[0];
     
     // 2. Transition away from 'pm'
     actor.send({ type: 'PM_DONE', pmOutput: { stories: [] } });
     
     // Verify that pmAC was aborted
     await vi.waitFor(() => {
       expect(pmAC.abort).toHaveBeenCalled();
       expect(pmAC.signal.aborted).toBe(true);
     }, { timeout: 1000 });
  });
});
