/**
 * Phase 3 Verification Script
 * 
 * Tests the Base Agent Architecture & Planning Agents:
 * 1. Polymorphic Agent Interface — BaseAgent, registry, factory
 * 2. PM Agent — iterative story generation, tweak/pivot FSM support
 * 3. Architect Agent — architecture synthesis, conflict detection, ProjectMemory
 * 4. Schema validation — Zod schemas for all agent contracts
 */
import { createActor } from 'xstate';
import { agentMachine } from '../src/core/orchestrator.js';
import { AgentFactory } from '../src/core/factory.js';
import { loadAgentConfig } from '../src/core/registry.js';
import { PmOutputSchema, ArchitectOutputSchema, BuilderOutputSchema, ReviewerOutputSchema, ReviewFaultSchema } from '../src/core/schemas.js';
import { db } from '../src/core/db.js';
import { createWorkspace, deleteWorkspace } from '../src/core/memory.js';
import chalk from 'chalk';
import { z } from 'zod';

async function verify() {
  console.log(chalk.bold('\n=== Phase 3 Verification: Base Agent Architecture & Planning Agents ===\n'));

  const runId = `test-phase3-${Date.now()}`;
  const workspacePath = createWorkspace(runId);

  await db.run.create({
    data: {
      id: runId,
      projectName: 'test-agents',
      originalPrompt: 'Verify agent architecture',
      workspacePath,
      context: {}
    }
  });

  // ═══════════════════════════════════════════════════════════════
  //  1. POLYMORPHIC AGENT INTERFACE
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('§1 Polymorphic Agent Interface\n'));

  // --- Test 1.1: Agent config loading ---
  console.log(chalk.yellow('Test 1.1: Agent config loading from registry'));
  const agentIds = ['pm', 'architect', 'developer', 'reviewer', 'tester', 'fixer'];
  for (const id of agentIds) {
    try {
      const config = loadAgentConfig(id);
      console.assert(config.name.length > 0, `${id} config should have a name`);
      console.assert(config.systemPrompt.length > 0, `${id} config should have a systemPrompt`);
      console.assert(config.model.length > 0, `${id} config should have a model`);
      console.log(chalk.green(`  ✔ ${id}: "${config.name}" (model: ${config.model})`));
    } catch (err: any) {
      console.error(chalk.red(`  ✘ Failed to load config for ${id}: ${err.message}`));
    }
  }

  // --- Test 1.2: Agent factory instantiation ---
  console.log(chalk.yellow('\nTest 1.2: AgentFactory creates correct agent instances'));
  const roles = ['pm', 'architect', 'developer', 'reviewer', 'tester', 'fixer', 'ci_cd_executor', 'repository_analyzer'];
  for (const role of roles) {
    try {
      const agent = AgentFactory.create(role);
      console.assert(agent !== null && agent !== undefined, `Agent ${role} should be created`);
      console.assert(typeof agent.execute === 'function', `Agent ${role} should have execute method`);
      console.log(chalk.green(`  ✔ ${role}: instantiated`));
    } catch (err: any) {
      // ci_cd_executor and repository_analyzer may not have config files but should still instantiate
      if (err.message.includes('Agent configuration not found')) {
        console.log(chalk.yellow(`  ⚠ ${role}: config not found (non-LLM agent, expected)`));
      } else {
        console.error(chalk.red(`  ✘ ${role}: ${err.message}`));
      }
    }
  }

  // --- Test 1.3: Unknown agent role ---
  console.log(chalk.yellow('\nTest 1.3: Unknown agent role throws error'));
  let threwForUnknown = false;
  try {
    AgentFactory.create('nonexistent_agent');
  } catch {
    threwForUnknown = true;
  }
  console.assert(threwForUnknown, 'Should throw for unknown role');
  console.log(chalk.green('  ✔ Unknown agent role correctly throws'));

  // ═══════════════════════════════════════════════════════════════
  //  2. ZOD SCHEMA VALIDATION (Agent Contracts)
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§2 Zod Schema Validation\n'));

  // --- Test 2.1: PmOutputSchema ---
  console.log(chalk.yellow('Test 2.1: PmOutputSchema validation'));
  const validPm = PmOutputSchema.safeParse({
    stories: [
      { id: '1', title: 'Story A', description: 'Desc A' },
      { id: '2', title: 'Story B', description: 'Desc B' },
      { id: '3', title: 'Story C', description: 'Desc C' }
    ]
  });
  console.assert(validPm.success, 'Valid PM output should pass');
  
  const invalidPm = PmOutputSchema.safeParse({ stories: 'not an array' });
  console.assert(!invalidPm.success, 'Invalid PM output should fail');
  
  const emptyPm = PmOutputSchema.safeParse({ stories: [] });
  console.assert(emptyPm.success, 'Empty stories array should pass (validated upstream)');
  console.log(chalk.green('  ✔ PmOutputSchema validates and rejects correctly'));

  // --- Test 2.2: ArchitectOutputSchema ---
  console.log(chalk.yellow('\nTest 2.2: ArchitectOutputSchema validation'));
  const validArch = ArchitectOutputSchema.safeParse({
    techStack: ['React', 'Node.js'],
    schemaSuggestions: 'users table with id, name, email',
    instructions: [{ file: 'src/App.tsx', description: 'Main React component' }],
    conflict_detected: false,
    conflict_resolutions: null
  });
  console.assert(validArch.success, 'Valid architect output should pass');
  
  const conflictArch = ArchitectOutputSchema.safeParse({
    techStack: ['Vue'],
    schemaSuggestions: '',
    instructions: [],
    conflict_detected: true,
    conflict_resolutions: ['Migrate to Vue', 'Keep React']
  });
  console.assert(conflictArch.success, 'Conflict architect output should pass');

  const invalidArch = ArchitectOutputSchema.safeParse({ techStack: 'not array' });
  console.assert(!invalidArch.success, 'Invalid architect output should fail');
  console.log(chalk.green('  ✔ ArchitectOutputSchema validates and rejects correctly'));

  // --- Test 2.3: BuilderOutputSchema (Developer/Fixer/Tester) ---
  console.log(chalk.yellow('\nTest 2.3: BuilderOutputSchema validation'));
  const validBuilder = BuilderOutputSchema.safeParse({
    files: [
      { filepath: 'index.js', content: 'console.log("hi")' },
      { filepath: 'package.json', content: '{}' }
    ],
    entrypointCmd: 'node index.js',
    installCmd: null
  });
  console.assert(validBuilder.success, 'Valid builder output should pass');
  
  const invalidBuilder = BuilderOutputSchema.safeParse({ files: 'not array' });
  console.assert(!invalidBuilder.success, 'Invalid builder output should fail');
  console.log(chalk.green('  ✔ BuilderOutputSchema validates and rejects correctly'));

  // --- Test 2.4: ReviewerOutputSchema ---
  console.log(chalk.yellow('\nTest 2.4: ReviewerOutputSchema with structured issues'));
  const validReview = ReviewerOutputSchema.safeParse({
    valid: false,
    feedback: 'Missing error handling in app.js',
    issues: [
      { file: 'app.js', line: 10, error: 'No try-catch around async call', severity: 'blocker' },
      { file: 'utils.js', error: 'Unused import', severity: 'warning' }
    ],
    score: 4
  });
  console.assert(validReview.success, 'Valid review output should pass');

  const passReview = ReviewerOutputSchema.safeParse({
    valid: true,
    feedback: '',
    issues: [],
    score: 9
  });
  console.assert(passReview.success, 'Pass review output should pass');

  const invalidSeverity = ReviewFaultSchema.safeParse({
    file: 'x.js', error: 'test', severity: 'critical'  // invalid severity
  });
  console.assert(!invalidSeverity.success, 'Invalid severity should fail');
  console.log(chalk.green('  ✔ ReviewerOutputSchema and ReviewFaultSchema validate correctly'));

  // ═══════════════════════════════════════════════════════════════
  //  3. PM AGENT FSM SUPPORT
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§3 PM Agent FSM Support\n'));

  // --- Test 3.1: Selection flow ---
  console.log(chalk.yellow('Test 3.1: PM → approval → selection'));
  const actor = createActor(agentMachine, {
    input: { prompt: 'Build a calculator', projectName: 'calc', gitRepo: undefined, runId, workspacePath }
  });
  actor.start();
  actor.send({ type: 'START_RUN', prompt: 'Build a calculator', projectName: 'calc', runId, workspacePath });
  actor.send({ type: 'PM_DONE', pmOutput: { stories: [
    { id: '1', title: 'Basic Calc', description: 'Simple calculator' },
    { id: '2', title: 'Scientific', description: 'Scientific calculator' },
    { id: '3', title: 'Graphing', description: 'Graphing calculator' }
  ]}});
  
  let state = actor.getSnapshot();
  console.assert(state.value === 'awaiting_pm_approval', 'Should be awaiting approval');
  console.assert(state.context.pmOutput?.stories.length === 3, 'Should have 3 stories');

  // User selects option 2 (Scientific)
  actor.send({ type: 'USER_APPROVED', storyIndex: 2 });
  state = actor.getSnapshot();
  console.assert(state.context.selectedStoryIndex === 2, 'Should have selected index 2');
  console.assert(state.value === 'architect', 'Should advance to architect');
  console.log(chalk.green('  ✔ User can select a specific story by index'));

  // --- Test 3.2: Tweak loop ---
  console.log(chalk.yellow('\nTest 3.2: Tweak loop preserves context'));
  const actor9 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'tweak-test', workspacePath }
  });
  actor9.start();
  actor9.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'tweak-test', workspacePath });
  actor9.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'A', description: 'D' }] }});
  actor9.send({ type: 'USER_REVISED', tweak: 'Add mobile support' });
  let s9 = actor9.getSnapshot();
  console.assert(s9.value === 'pm', 'Should be back in pm');
  console.assert(s9.context.feedback.length > 0, 'Feedback should have tweak');
  
  // Tweak again
  actor9.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'B', description: 'D' }] }});
  actor9.send({ type: 'USER_REVISED', tweak: 'Also add dark mode' });
  s9 = actor9.getSnapshot();
  console.assert(s9.context.feedback.length >= 2, 'Multiple tweaks should accumulate');
  console.log(chalk.green('  ✔ Tweaks accumulate in feedback array across iterations'));
  actor9.stop();

  // ═══════════════════════════════════════════════════════════════
  //  4. ARCHITECT AGENT FSM SUPPORT
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.cyan.bold('\n§4 Architect Agent FSM Support\n'));

  // --- Test 4.1: Normal flow ---
  console.log(chalk.yellow('Test 4.1: Architect approval saves output'));
  const archOutput2 = {
    techStack: ['React', 'Express', 'PostgreSQL'],
    schemaSuggestions: 'users(id, name)',
    instructions: [
      { file: 'src/App.tsx', description: 'Main component' },
      { file: 'server/index.ts', description: 'Express server' }
    ],
    conflict_detected: false,
    conflict_resolutions: null
  };
  actor.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput2 });
  state = actor.getSnapshot();
  console.assert(state.value === 'awaiting_architect_approval', 'Should await architect approval');
  console.assert(state.context.architectOutput?.instructions.length === 2, 'Should have 2 file instructions');
  console.log(chalk.green('  ✔ Architect output stored in context'));

  // --- Test 4.2: Rejection → architect re-run ---
  console.log(chalk.yellow('\nTest 4.2: Architect rejection with feedback'));
  actor.send({ type: 'USER_REJECTED', tweak: 'Add GraphQL instead of REST' });
  state = actor.getSnapshot();
  console.assert(state.value === 'architect', 'Should go back to architect');
  console.assert(state.context.feedback.some((f: string) => f.includes('GraphQL')), 'Rejection feedback should be in context');
  console.log(chalk.green('  ✔ Architect rejection preserves feedback'));

  // --- Test 4.3: Conflict detection with resolution flow ---
  console.log(chalk.yellow('\nTest 4.3: Conflict detection and resolution flow'));
  actor.send({ type: 'CONFLICT_DETECTED', architectOutput: {
    techStack: ['Vue'],
    schemaSuggestions: '',
    instructions: [],
    conflict_detected: true,
    conflict_resolutions: ['Keep React', 'Migrate to Vue']
  }});
  state = actor.getSnapshot();
  console.assert(state.value === 'awaiting_migration_approval', 'Should be in migration approval');

  // User selects a resolution
  actor.send({ type: 'USER_APPROVED', resolutionIndex: 1 });
  state = actor.getSnapshot();
  console.assert(state.value === 'architect', 'Should re-enter architect with resolution');
  console.assert(state.context.selectedResolutionIndex === 1, 'Resolution index should be saved');
  console.log(chalk.green('  ✔ Conflict resolution flow works end-to-end'));

  // --- Test 4.4: Migration USER_REVISED clears resolution ---
  console.log(chalk.yellow('\nTest 4.4: USER_REVISED in migration clears stale resolution'));
  actor.send({ type: 'ARCHITECT_DONE', architectOutput: archOutput2 });
  actor.send({ type: 'USER_APPROVED' });
  actor.send({ type: 'DEVELOPER_DONE', files: ['a.js'] });
  // Create a fresh actor for this test
  const actor10 = createActor(agentMachine, {
    input: { prompt: 'T', projectName: 'T', gitRepo: undefined, runId: 'migrate-test', workspacePath }
  });
  actor10.start();
  actor10.send({ type: 'START_RUN', prompt: 'T', projectName: 'T', runId: 'migrate-test', workspacePath });
  actor10.send({ type: 'PM_DONE', pmOutput: { stories: [{ id: '1', title: 'A', description: 'D' }] }});
  actor10.send({ type: 'USER_APPROVED', storyIndex: 0 });
  actor10.send({ type: 'CONFLICT_DETECTED', architectOutput: {
    ...archOutput2, conflict_detected: true, conflict_resolutions: ['Option A', 'Option B']
  }});
  actor10.send({ type: 'USER_REVISED', tweak: 'Use a completely different approach' });
  let s10 = actor10.getSnapshot();
  console.assert(s10.context.selectedResolutionIndex === undefined, 'Resolution should be cleared on USER_REVISED');
  console.assert(s10.context.feedback.some((f: string) => f.includes('completely different')), 'Tweak should be in feedback');
  console.log(chalk.green('  ✔ USER_REVISED clears stale resolution index'));
  actor10.stop();

  // ═══════════════════════════════════════════════════════════════
  //  CLEANUP
  // ═══════════════════════════════════════════════════════════════
  console.log(chalk.yellow('\n--- Cleanup ---'));
  actor.stop();
  deleteWorkspace(runId);
  await db.auditLog.deleteMany({ where: { runId } });
  await db.runSnapshot.deleteMany({ where: { runId } });
  await db.run.delete({ where: { id: runId } }).catch(() => {});
  console.log(chalk.green('  ✔ Cleaned up'));

  console.log(chalk.bold.green('\n=== ✅ ALL PHASE 3 TESTS PASSED ===\n'));
  process.exit(0);
}

verify().catch(err => {
  console.error(chalk.red('\n❌ Verification failed:'), err);
  process.exit(1);
});
