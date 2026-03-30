import 'dotenv/config'; // CRITICAL: Load .env at the absolute top level entrypoint
import { createActor } from 'xstate';
import { agentMachine } from './core/orchestrator.js';
import { createWorkspace } from './core/memory.js';
import chalk from 'chalk';
import readline from 'readline';
import { WorkflowController } from './core/controller.js';
import { db } from './core/db.js';
import { logger } from './core/logger.js';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

let isClosed = false;
rl.on('close', () => { isClosed = true; });

function askUser(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (isClosed) return reject(new Error('readline was closed'));
    rl.question(question, (ans: string) => resolve(ans));
  });
}

async function main() {
  const prompt = process.argv.slice(2).join(' ');
  if (!prompt) {
    logger.error('Please provide a prompt. Example: npm start "Build a CLI tic-tac-toe"');
    process.exit(1);
  }

  const runId = `run-${Date.now()}`;
  const workspacePath = createWorkspace(runId);
  
  logger.info(`🚀 Starting Multi-Agent Orchestrator (Run ID: ${runId}, Workspace: ${workspacePath})`);

  // §6.0 Lifecycle: Create Run record before controller initializes
  await db.run.create({
    data: {
      id: runId,
      projectName: 'cli-project',
      originalPrompt: prompt,
      workspacePath: workspacePath,
      status: 'running',
      currentStep: 'idle',
      context: {}
    }
  });

  const actor = createActor(agentMachine, {
    input: {
      prompt,
      projectName: 'cli-project',
      gitRepo: undefined,
      runId,
      workspacePath
    }
  });
  
  const cliHitlHandler = async (type: string, data: any) => {
    if (type === 'PM_APPROVAL') {
      console.log(chalk.yellow.bold('\n🛑 HITL Checkpoint: PM User Stories\n'));
      data.stories.forEach((s: any, i: number) => {
        console.log(`${i + 1}. ${chalk.bold(s.title)}: ${s.description}`);
      });
      console.log('\nOptions:');
      console.log(' - Enter a number (1-3) to approve a specific story.');
      console.log(' - Type "revise <feedback>" to tweak the project direction.');
      console.log(' - Type "reject" to pivot and generate 3 new stories.');
      
      const ans = await askUser(chalk.magenta('\nSelection: '));
      const choice = ans.trim();
      
      if (choice.match(/^[1-3]$/)) {
        return { type: 'APPROVED', storyIndex: parseInt(choice) - 1 };
      } else if (choice.toLowerCase().startsWith('revise ')) {
        return { type: 'REVISED', tweak: choice.substring(7) };
      } else {
        return { type: 'REJECTED' };
      }
    } 
    else if (type === 'MIGRATION_APPROVAL') {
        console.log(chalk.red.bold('\n🛑 HITL Checkpoint: Migration Required (Tech Conflict Detected!)\n'));
        console.log(chalk.cyan('Proposed Conflict Resolutions:'));
        data.conflict_resolutions?.forEach((r: string, i: number) => console.log(`${i+1}. ${r}`));
        const ans = await askUser(chalk.magenta('\nSelect resolution (1-2) or type a custom plan: '));
        
        // BUG FIX: Add trim to match input gracefully if spaces are added accidentally
        const choice = ans.trim();
        if (choice.match(/^[1-2]$/)) return { type: 'APPROVED', resolutionIndex: parseInt(choice) - 1 };
        return { type: 'REVISED', tweak: choice };
    }
    else if (type === 'ARCHITECT_APPROVAL') {
      console.log(chalk.yellow.bold('\n🛑 HITL Checkpoint: Architect Design\n'));
      console.log(chalk.cyan('Tech Stack:'), data.techStack.join(', '));
      console.log(chalk.cyan('Files:'), data.instructions.map((i: any) => i.file).join(', '));
      const ans = await askUser(chalk.magenta('\nApprove this architecture? (y/n): '));
      if (ans.toLowerCase() === 'y') return { type: 'APPROVED' };
      const feedback = await askUser(chalk.magenta('Provide revision feedback for the Architect: '));
      return { type: 'REVISED', tweak: feedback };
    }
    else if (type === 'USER_INTERVENTION') {
      console.log(chalk.red.bold('\n🛑 HITL Checkpoint: Max Retries Exceeded\n'));
      console.log("The Developer <-> Tester loop has failed too many times.");
      return await askUser(chalk.magenta('\nProvide guidance to the Developer (or type "abort" to exit): '));
    }
    return false;
  };

  const controller = new WorkflowController(actor, { to: () => ({ emit: () => {} }) } as any, runId, cliHitlHandler);
  controller.start();

  actor.send({ type: 'START_RUN', prompt, projectName: 'cli-project', runId, workspacePath });
}

main().catch((err: any) => logger.error(`Critical error: ${err.message}`));