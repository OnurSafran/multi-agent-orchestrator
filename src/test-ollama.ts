import { z } from 'zod';
import { BaseAgent } from './core/Agent.js';
import type { RunContext } from './core/memory.js';
import chalk from 'chalk';

// Concrete implementation of BaseAgent for testing
class TestAgent extends BaseAgent {
  constructor() {
    super('pm'); // Use 'pm' config as a base
  }

  async execute(context: RunContext): Promise<any> {
    const schema = z.object({
      greeting: z.string(),
      explanation: z.string()
    });

    console.log(chalk.yellow('\nTesting Ollama connection with qwen3.5:4b...'));
    try {
      const result = await this.invokeLlm(
        "You are a helpful assistant.",
        "Say hello and explain that you are running locally on Ollama.",
        schema,
        "test_output"
      );
      console.log(chalk.green('✅ Success! Model responded:'));
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(chalk.red('❌ Failed to connect or parse response:'), error);
      process.exit(1);
    }
  }
}

async function test() {
  const agent = new TestAgent();
  const mockContext: any = {
    feedback: []
  };
  await agent.execute(mockContext);
}

test().catch(console.error);
