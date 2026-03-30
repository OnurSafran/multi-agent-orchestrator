import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { ArchitectOutputSchema } from '../core/schemas.js';
import type { ArchitectOutput } from '../core/schemas.js';
import { listWorkspaceFiles } from '../core/tools.js';
import { db } from '../core/db.js';

export class ArchitectAgent extends BaseAgent {
  constructor() {
    super('architect');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<ArchitectOutput> {
    const projectMemory = await db.projectMemory.findUnique({
      where: { projectName: context.projectName }
    });

    const knownStack = projectMemory ? JSON.stringify(projectMemory.techStack) : 'No existing tech stack defined in ProjectMemory.';
    const globalRules = projectMemory ? JSON.stringify(projectMemory.globalRules) : 'No global rules established yet.';

    // Phase 3: Architect only needs structural awareness, not full file contents
    const fileTree = listWorkspaceFiles(context.workspacePath).map(f => `- ${f.filepath}`).join('\n');

    let customInstruction = `
      TASK: Design the technical architecture for the selected user story.

      IDENTITY & CONTEXT:
      - Project Name: ${context.projectName}
      - Existing Project Memory (STRICT CONSTRAINTS): ${knownStack}
      - Global Rules: ${globalRules}

      CURRENT WORKSPACE FILE TREE:
      ${fileTree || 'Empty workspace'}

      CONFLICT DETECTION:
      You MUST check if the requirements of the selected story conflict with the 'Existing Project Memory'.
      Example 1: If memory says "Tailwind CSS", but the story or prompt asks for "CSS Modules" or "Bootstrap", this is a CONFLICT.
      Example 2: If memory says "React", but the story implies "Vue", this is a CONFLICT.
      If a conflict is detected, set 'conflict_detected' to true and provide 2 resolution paths (e.g. "Migrate to Tailwind" or "Override with CSS Modules").
    `;

    const chosenResIndex = context.selectedResolutionIndex;
    const resolutions = context.architectOutput?.conflict_resolutions;

    if (chosenResIndex !== undefined && resolutions && resolutions[chosenResIndex]) {
      const chosenRes = resolutions[chosenResIndex];
      customInstruction += `\n\nCRITICAL OVERRIDE: The user has explicitly approved the following migration plan: "${chosenRes}". You MUST update the tech stack accordingly, proceed with the architecture design, and DO NOT set conflict_detected to true.`;
    }

    // Phase 3: Inject targeted feedback instead of generic dump
    if (context.userRevisions?.architect && context.userRevisions.architect.length > 0) {
      customInstruction += `\n\nUSER REVISIONS & FEEDBACK:\n${context.userRevisions.architect.join('\n\n')}`;
    }

    const userPrompt = this.assemblePrompt(context, customInstruction);

    const result = await this.invokeLlm("", userPrompt, ArchitectOutputSchema, "architect_output", signal);

    if (chosenResIndex !== undefined) {
      result.conflict_detected = false;
    }

    return result;
  }
}
