import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { PmOutputSchema } from '../core/schemas.js';
import type { PmOutput } from '../core/schemas.js';

export class PmAgent extends BaseAgent {
  constructor() {
    super('pm');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<PmOutput> {
    // Phase 3: Check only PM-specific history
    const pmRevisions = context.userRevisions?.pm || [];
    const isTweak = pmRevisions.length > 0;

    let customInstruction = `INITIAL USER PROMPT: "${context.originalPrompt}"\n\n` +
      `As a PM, your task is to provide 3 distinct directions for this project: "${context.projectName}".\n` +
      `Keep suggestions grounded and essential. If it's a general request (like 'todo app'), ` +
      `start with standard, high-utility base versions (e.g., offline-first notepad style). ` +
      `Don't overcomplicate. Focus on what the user *actually* needs first.`;

    if (isTweak) {
      customInstruction += `\n\nNote: The user requested changes to the previous stories. Please provide 3 NEW or REVISED stories reflecting the feedback:\n`;
      customInstruction += pmRevisions.join('\n\n');
    } else {
      customInstruction += `\n\nThis is the initial generation. Provide 3 diverse, yet simple and practical directions.`;
    }

    const userPrompt = this.assemblePrompt(context, customInstruction);
    const result = await this.invokeLlm("", userPrompt, PmOutputSchema, "pm_output", signal);

    return result;
  }
}
