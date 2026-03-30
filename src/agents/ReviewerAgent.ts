import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { ReviewerOutputSchema } from '../core/schemas.js';
import type { ReviewerOutput } from '../core/schemas.js';
import { getGitDiff, listWorkspaceFiles } from '../core/tools.js';

export class ReviewerAgent extends BaseAgent {
  constructor() {
    super('reviewer');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<ReviewerOutput> {
    const diff = getGitDiff(context.workspacePath);
    const fileList = listWorkspaceFiles(context.workspacePath);
    const fileTree = fileList.map(f => `- ${f.filepath}`).join('\n');

    const architectPlan = context.architectOutput;
    const selectedStory = context.selectedStoryIndex !== undefined && context.pmOutput
      ? context.pmOutput.stories[context.selectedStoryIndex]
      : null;

    const customInstruction = `
## **Review Task**

Analyze the following code changes for architectural adherence, logic flaws, and code smells.

## **Architecture Plan (Reference)**

Tech Stack: ${architectPlan?.techStack ? JSON.stringify(architectPlan.techStack) : 'N/A'}  
Schema: ${architectPlan?.schemaSuggestions || 'None'}  
Expected Files:  
${architectPlan?.instructions ? architectPlan.instructions.map((inst: any) =>
`- ${inst.file}: ${inst.description}`
).join('\n') : 'None'}

## **User Story (Reference)**

${selectedStory ? JSON.stringify(selectedStory, null, 2) : 'N/A'}

## **Workspace File Tree**

${fileTree || 'Empty workspace'}

## **Code Changes (git diff)**

\`\`\`diff  
${diff || 'No diff available — workspace may be empty or no commits exist.'}  
\`\`\`

## **Instructions**

1. Check if ALL files from the architecture plan are present  
2. Verify the code follows the specified tech stack  
3. Look for logic errors, missing error handling, and security issues  
4. For each issue found, provide:  
  * file: the exact relative file path (e.g., 'app.js'). If a file is missing entirely, use the EXPECTED filename. Do NOT use descriptive text like "No files found" in this field.
  * line: the approximate line number (or null if unidentifiable)
  * error: a specific, actionable description  
  * severity: 'blocker' (must fix), 'warning' (should fix), or 'info' (suggestion)
5. Set valid=true ONLY if there are zero blockers  
6. Provide a score from 0-10 based on overall code quality
    `;
    const userPrompt = this.assemblePrompt(context, customInstruction);
    return this.invokeLlm("", userPrompt, ReviewerOutputSchema, "reviewer_output", signal);
  }
}
