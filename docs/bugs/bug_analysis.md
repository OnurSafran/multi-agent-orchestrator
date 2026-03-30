Multi-Agent Orchestrator Code Review

🔴 1. Critical Bugs

A. Binary File Corruption during Git Diff (Memory Leak / Crash Risk)

File: bundle (3).txt -> tools.ts (listWorkspaceFiles)
Issue: You have logic to bypass the 100KB file size limit if a file was explicitly modified in the git diff. However, the condition accidentally bypasses the binary file check as well. If a user modifies an image (e.g., .png), it will be read using fs.readFileSync(fullPath, 'utf8'). Reading a binary file as a UTF-8 string will flood the LLM context with massive amounts of garbage characters, likely crashing the run or exceeding context limits.
Fix: Separate the binary check from the modified check.

// ❌ Current (tools.ts ~line 179)
if (!isModified && (stat.size > 100 \* 1024 || isLikelyBinary)) {
logger.debug(`[listWorkspaceFiles] Skipping large or binary file: ${relativePath}`);
continue;
}

// ✅ Fix
if (isLikelyBinary) {
logger.debug(`[listWorkspaceFiles] Skipping binary file: ${relativePath}`);
continue;
}
if (!isModified && stat.size > 100 \* 1024) {
logger.debug(`[listWorkspaceFiles] Skipping large unmodified file: ${relativePath}`);
continue;
}

B. Swallowed Zod Validation Errors

File: bundle (3).txt -> Agent.ts (invokeLlm)
Issue: In your manual fallback JSON parsing block, if Zod's schema.parse(tempParsed) throws a validation error (e.g., missing a required field), the empty catch (e) block swallows the specific error message. The code then falls through and throws a generic "failed to generate valid structured output". This makes debugging LLM hallucination extremely difficult because you lose the exact reason why validation failed.
Fix: Capture the parsing error and pass it down.

// ❌ Current (Agent.ts ~line 57)
} catch (e) {
// Fall through to retry or throw
}
if (!parsed) {
throw new Error(`${this.config.name} failed to generate valid structured output`);
}

// ✅ Fix
} catch (e: any) {
throw new Error(`Zod validation failed: ${e.message}`);
}

🟡 2. Logic Flaws & Context Optimization

A. "Double Story" Prompt Duplication

File: DeveloperAgent.ts & Agent.ts
Issue: In DeveloperAgent.ts, you explicitly inject the selectedStory JSON into the customInstruction template string. However, when you pass this to this.assemblePrompt(context, customInstruction), the base class assemblePrompt automatically appends the selected story again to the end of the prompt. This wastes tokens, repeats context, and can confuse the LLM.
Fix: Remove the automatic append logic from assemblePrompt if customInstructions are provided, or remove it from the DeveloperAgent string.

// ✅ Fix in Agent.ts (`assemblePrompt`)
protected assemblePrompt(context: RunContext, customInstructions: string = ''): string {
let prompt = customInstructions || `User Prompt: ${context.originalPrompt}`;
// Only append PM output if we aren't using a custom instruction template
if (!customInstructions && context.pmOutput) {
prompt += `\n\nSelected Story: ${context.selectedStoryIndex !== undefined ? JSON.stringify(context.pmOutput.stories[context.selectedStoryIndex]) : 'N/A'}`;
}
return prompt;
}

B. The 500-Retry Infinite Loop Trap

File: bundle (3).txt -> Agent.ts (invokeLlm)
Issue: You implemented an excellent fallback to { type: "json_object" } if a strict schema validation fails with a 500 vocabulary error. However, if the fallback text output fails Zod validation, it falls into the catch (fallbackErr: any) block, and then proceeds to the global retry (if (retryCount < 1)).
The bug? The recursive retry calls this.invokeLlm using the original strict schema (zodResponseFormat). This guarantees the retry will hit the exact same 500 error again, rendering the retry useless.
Fix: You need to pass a flag that forces subsequent retries into fallback mode, or simply rely on standard json mode entirely if strict outputs are unstable.

🔵 3. TypeScript & Maintainability Improvements

A. Unnecessary any Casting in XState Actions

File: bundle (3).txt -> orchestrator.ts
Issue: XState v5 provides strict typing for events in the setup block. However, your actions heavily use type assertions like (event as any).tweak instead of narrowing the event type. This defeats TypeScript's strictness and hides potential refactoring bugs.
Fix: Check the event type before accessing properties to properly narrow the union type.

// ❌ Current
if (event.type === 'USER_REVISED') {
entry = `[Proposed Solution]\n...\n[User Revision Prompt]\n${(event as any).tweak}`;
}

// ✅ Fix
if (event.type === 'USER_REVISED') {
entry = `[Proposed Solution]\n...\n[User Revision Prompt]\n${event.tweak}`; // TS knows event has 'tweak' here
}

B. Missing Binary Filter in Targeted Load

File: bundle (3).txt -> tools.ts (getSpecificFilesContext)
Issue: Similar to the issue in listWorkspaceFiles, your targeted load fallback (fs.statSync(safePath)) checks if the file is <= 500 \* 1024 (500KB) but never checks if it's a binary file. If an agent hallucinated and asked to review an .mp4 or .pdf file that happens to be under 500KB, the system will inject it as raw UTF-8 into the context.
Fix: Add if (/\.(jpg|jpeg|png|gif|zip|exe|pdf|mp4)$/i.test(target)) logic to skip targeted loading of binary files.
