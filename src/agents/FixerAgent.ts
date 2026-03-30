import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { BuilderOutputSchema } from '../core/schemas.js';
import type { BuilderOutput } from '../core/schemas.js';
import { getSpecificFilesContext, listWorkspaceFiles } from '../core/tools.js';

export class FixerAgent extends BaseAgent {
  constructor() {
    super('fixer');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<BuilderOutput> {
    // Phase 3: Segmented feedback retrieval
    const revs = context.userRevisions?.fixer || [];
    const feedbackStr = revs.length > 0 ? revs.join('\n---\n') : 'No user intervention provided.';

    // Phase 3: Structured review issues extraction
    const reviewerLogs = context.systemLogs?.reviewer || [];
    const structuredIssues = reviewerLogs.length > 0
      ? JSON.stringify(reviewerLogs, null, 2)
      : 'No structured review issues.';

    // Phase 3: CI/CD execution logs extraction
    const cicdLogs = context.systemLogs?.cicd || [];
    const ciCdSection = cicdLogs.length > 0
      ? cicdLogs.map((log: any) => `Exit Code: ${log.exit_code}\nSTDOUT:\n${log.stdout}\nSTDERR:\n${log.stderr}`).join('\n\n')
      : 'No CI/CD logs available.';

    // Phase 3: Dynamically extract specific target file paths needed for context
    const targetFiles = new Set<string>();

    // CRITICAL FIX: Fetch actual workspace files to validate extracted paths
    // This prevents infrastructure paths (like `.docker/run/docker.sock`) from polluting targetFiles,
    // which previously resulted in LLMs being sent an empty workspace context string.
    const workspaceFiles = listWorkspaceFiles(context.workspacePath);
    const validFilePaths = new Set(workspaceFiles.map(f => f.filepath));

    // 1. Files cited in code reviews
    reviewerLogs.forEach((r: any) => {
      if (r.file && validFilePaths.has(r.file)) {
        targetFiles.add(r.file);
      }
    });

    // 2. Files implicitly referenced in CI/CD stdout/stderr output
    cicdLogs.forEach((log: any) => {
      const combinedLogs = `${log.stdout || ''}\n${log.stderr || ''}`;
      const matches = combinedLogs.match(/(?:[\w-]+\/)*[\w-]+\.\w+/g);
      if (matches) {
        matches.forEach((m: string) => {
          // Verify the file actually exists in the workspace
          if (validFilePaths.has(m)) {
            targetFiles.add(m);
          } else if (validFilePaths.has('./' + m)) {
            targetFiles.add('./' + m);
          }
        });
      }
    });

    // CRITICAL FIX 3. Fallback: If no valid files were targeted, at least provide the last modified files
    if (targetFiles.size === 0 && context.lastBuildCmds?.files) {
        context.lastBuildCmds.files.forEach((f: any) => {
            const fp = typeof f === 'string' ? f : f.filepath;
            if (fp && validFilePaths.has(fp)) targetFiles.add(fp);
        });
    }

    // CRITICAL FIX 4. Final Fallback: If context is STILL empty, load all architected files so the LLM isn't blind
    if (targetFiles.size === 0 && context.architectOutput?.instructions) {
        context.architectOutput.instructions.forEach((inst: any) => {
            if (inst.file && validFilePaths.has(inst.file)) targetFiles.add(inst.file);
        });
    }

    // Provide only the required files to save context tokens
    const workspaceContext = getSpecificFilesContext(context.workspacePath, Array.from(targetFiles));

    const customInstruction = `
      ## **Precision Fix Task**

      You are the Fixer Agent. You must provide TARGETED, SURGICAL fixes only.  
      Do NOT rewrite entire files unless absolutely necessary.

      ## **Current Workspace Context**

      ${workspaceContext}

      ## **Structured Review Issues (from Reviewer)**

      ${structuredIssues}

      ## **CI/CD Execution Logs (from Sandbox)**

      ${ciCdSection}

      ## **User Error Feedback (raw)**

      ${feedbackStr}

      ## **Architect's Original Instructions**

      ${JSON.stringify(context.architectOutput?.instructions)}

      ## **Rules**

      1. Only modify files that have actual issues  
      2. Fix the SPECIFIC errors listed above  
      3. Preserve all working code  
      4. Write the COMPLETE file content for each file you fix (not diffs)  
      5. Do NOT add unnecessary files or changes
    `;

    const userPrompt = this.assemblePrompt(context, customInstruction);
    return this.invokeLlm("", userPrompt, BuilderOutputSchema, "fixer_output", signal);
  }
}