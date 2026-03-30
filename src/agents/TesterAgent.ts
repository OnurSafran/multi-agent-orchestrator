import { BaseAgent } from '../core/Agent.js';
import type { RunContext } from '../core/memory.js';
import { BuilderOutputSchema } from '../core/schemas.js';
import type { BuilderOutput } from '../core/schemas.js';
import { getSpecificFilesContext } from '../core/tools.js';

export class TesterAgent extends BaseAgent {
  constructor() {
    super('tester');
  }

  async execute(context: RunContext, signal?: AbortSignal): Promise<BuilderOutput> {
    const architectPlan = context.architectOutput;
    const selectedStory = context.selectedStoryIndex !== undefined && context.pmOutput
      ? context.pmOutput.stories[context.selectedStoryIndex]
      : null;

    // Phase 3: Tester receives files from Architect Plan + Developer's actual modified files
    const allTargetFiles = new Set<string>();
    
    // Safely extract paths from architect plan
    architectPlan?.instructions?.forEach((inst: any) => {
      if (inst && typeof inst.file === 'string') allTargetFiles.add(inst.file);
    });
    
    // Safely extract paths from actual developer outputs, handling both string and object formats
    context.lastBuildCmds?.files?.forEach((f: any) => {
      if (typeof f === 'string') {
        allTargetFiles.add(f);
      } else if (f && typeof f.filepath === 'string') {
        allTargetFiles.add(f.filepath);
      }
    });

    // IMPROVEMENT 1: Aggressive Context Pruning
    // Filter out configs, css, html, and standard entrypoints to drastically reduce prompt size & processing time
    let codeFilesOnly = Array.from(allTargetFiles).filter(f => {
      const isCode = /\.(js|ts|jsx|tsx|py|go|java|rb)$/i.test(f);
      const isNotConfig = !f.endsWith('.json') && !f.includes('config');
      return isCode && isNotConfig;
    });

    const nonBoilerplate = codeFilesOnly.filter(f => 
      !f.endsWith('index.js') && !f.endsWith('index.ts') && !f.endsWith('App.js') && !f.endsWith('App.tsx') && !f.endsWith('main.ts') && !f.endsWith('main.js')
    );
    
    // BUG FIX: Prevent an empty context crash. If the developer strictly only modified an entrypoint 
    // file (e.g., App.js in a single-file React component), fallback and enforce testing of that file.
    if (nonBoilerplate.length > 0) {
      codeFilesOnly = nonBoilerplate;
    }
    
    // Fallback if no specific code extensions were recognized (e.g. they only modified HTML files)
    if (codeFilesOnly.length === 0) {
      codeFilesOnly = Array.from(allTargetFiles);
    }

    // IMPROVEMENT 2: Scope Limitation
    // Take only the top 2-3 logic files to keep the LLM fast and laser-focused
    const leanContextFiles = codeFilesOnly.slice(0, 3);
    const workspaceContext = getSpecificFilesContext(context.workspacePath, leanContextFiles);

    const customInstruction = `
## **Test Authoring Task**

You are the Tester Agent (Test Suite Author). Your job is to author a fast, robust, and isolated test suite.

## **Architecture Plan**

Tech Stack: ${architectPlan?.techStack ? JSON.stringify(architectPlan.techStack) : 'N/A'}  

## **User Story**

${selectedStory ? JSON.stringify(selectedStory, null, 2) : 'N/A'}

## **Targeted Workspace Context (Lean subset of core logic)**

${workspaceContext || 'No source files targeted.'}

## **Strict Requirements for Quality & Speed**

1. **LASER FOCUS (CRITICAL):** Choose exactly ONE file from the workspace context above (preferably a backend controller, API router, or core utility). Write exactly ONE comprehensive test file for it. Do NOT attempt to test the entire application.
2. **ISOLATION & MOCKING:** Do NOT rely on real databases, network requests, or external services. You MUST mock file systems (fs), databases (sqlite, mongo, etc.), and external APIs (axios, fetch).
3. **FRAMEWORK MATCHING:** Use the standard test framework for the stack (e.g., 'jest' or 'mocha' for Node, 'pytest' for Python).
4. **FILE NAMING:** Name the test file appropriately based on the file you chose to test (e.g., if testing 'backend/server.js', name it 'backend/server.test.js').
5. **EXECUTION:** - \`entrypointCmd\`: Must be the exact test command (e.g., \`npx jest backend/server.test.js\` or \`npm test\`).
   - \`installCmd\`: Must include any needed test dependencies (e.g., \`npm install -D jest supertest\`). Set to null if using standard library tools.

Your output \`files\` array MUST contain exactly 1 item.
    `;
    const userPrompt = this.assemblePrompt(context, customInstruction);
    return this.invokeLlm("", userPrompt, BuilderOutputSchema, "tester_output", signal);
  }
}