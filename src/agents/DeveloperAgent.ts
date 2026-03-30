import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { BuilderOutputSchema } from '../core/schemas.js';
import type { BuilderOutput } from '../core/schemas.js';

export class DeveloperAgent extends BaseAgent {
  constructor() {
    super('developer');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<BuilderOutput> {
    const selectedStory = context.selectedStoryIndex !== undefined && context.pmOutput
      ? context.pmOutput.stories[context.selectedStoryIndex]
      : null;
    const architectPlan = context.architectOutput;

    const customInstruction = `
      You are generating the INITIAL CODEBASE for a greenfield project. This is a one-shot generation — write ALL files completely.

      ## **User Story**

      ${selectedStory ? JSON.stringify(selectedStory, null, 2) : 'N/A'}

      ## **Tech Stack**

      ${architectPlan?.techStack ? JSON.stringify(architectPlan.techStack) : 'N/A'}

      ## **Database / Schema Suggestions**

      ${architectPlan?.schemaSuggestions || 'None'}

      ## **File Tree & Instructions**

      The Architect has specified the following files to create. You MUST create ALL of them:  
      ${architectPlan?.instructions ? architectPlan.instructions.map((inst: any) =>
        `- **${inst.file}**: ${inst.description}`
      ).join('\n') : 'No instructions provided.'}

      ## **Requirements**

      1. Write the FULL, EXACT content for EVERY file listed above.  
      2. Use the specified tech stack — do not deviate.  
      3. Code must be clean, well-commented, and production-quality.  
      4. IMPORTANT: 'entrypointCmd' should be the command to run the main app (e.g., 'node index.js'). Set to null for static web projects (index.html).  
      5. IMPORTANT: 'installCmd' should only use standard npm package names. NEVER use Git SSH URLs.  
      6. Do NOT use diffs — write complete file contents.
    `;

    const userPrompt = this.assemblePrompt(context, customInstruction);
    return this.invokeLlm("", userPrompt, BuilderOutputSchema, "developer_output", signal);
  }
}
