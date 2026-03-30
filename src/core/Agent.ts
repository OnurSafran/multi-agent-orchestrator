import 'dotenv/config'; // 1. CRITICAL: Ensure .env variables are actively loaded
import { z } from 'zod';
import type { RunContext } from './memory.js';
import type { AgentConfig } from './registry.js';
import { loadAgentConfig } from './registry.js';
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import { logger, logAgentPrompt, logAgentResponse } from './logger.js';

export interface IAgent {
  execute(context: RunContext, signal?: AbortSignal, onLog?: (chunk: string) => void): Promise<any>;
}

export abstract class BaseAgent implements IAgent {
  protected config: AgentConfig;
  protected llm: OpenAI;
  protected isGemini: boolean;

  constructor(protected roleId: string) {
    this.config = loadAgentConfig(this.roleId);
    const options: any = {
      timeout: 300000 
    };

    this.isGemini = this.config.model.toLowerCase().includes('gemini');
    
    let globalBaseURL = process.env.LLM_BASE_URL?.trim() || undefined;
    if (globalBaseURL?.startsWith('"') && globalBaseURL?.endsWith('"')) {
      globalBaseURL = globalBaseURL.slice(1, -1);
    }
    if (globalBaseURL?.startsWith("'") && globalBaseURL?.endsWith("'")) {
      globalBaseURL = globalBaseURL.slice(1, -1);
    }
    
    const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
    
    options.baseURL = this.config.baseURL;
    if (!options.baseURL) {
      if (this.isGemini) {
        options.baseURL = globalBaseURL?.includes('generativelanguage') ? globalBaseURL : GEMINI_BASE_URL;
      } else {
        options.baseURL = globalBaseURL;
      }
    }

    if (options.baseURL && !options.baseURL.endsWith('/')) {
      options.baseURL += '/';
    }
    
    if (this.config.apiKeyEnv) {
      options.apiKey = process.env[this.config.apiKeyEnv];
    } else if (this.isGemini) {
      options.apiKey = process.env.GEMINI_API_KEY || process.env.LLM_API_KEY;
    } else {
      options.apiKey = process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
    }

    if (!options.apiKey) {
      logger.warn(`[Agent] Missing API Key for model ${this.config.model}. Defaulting to a dummy key.`);
      options.apiKey = 'dummy-key';
    }

    this.llm = new OpenAI(options);
  }

  abstract execute(context: RunContext, signal?: AbortSignal, onLog?: (chunk: string) => void): Promise<any>;

  protected assemblePrompt(context: RunContext, customInstructions: string = ''): string {
    let prompt = customInstructions || `User Prompt: ${context.originalPrompt}`;
    
    if (!customInstructions && context.pmOutput) {
      prompt += `\n\nSelected Story: ${context.selectedStoryIndex !== undefined && context.pmOutput.stories?.[context.selectedStoryIndex] ? JSON.stringify(context.pmOutput.stories[context.selectedStoryIndex]) : 'N/A'}`;
    }

    return prompt;
  }

  protected async invokeLlm<T>(systemAdditions: string, userContent: string, schema: z.ZodType<T>, schemaName: string, signal?: AbortSignal, retryCount = 0, lastErrorMsg?: string): Promise<T> {
    const responseFormat = zodResponseFormat(schema, schemaName);
    const schemaJsonStr = JSON.stringify(responseFormat.json_schema.schema, null, 2);
    
    const systemMessage = `${this.config.systemPrompt}\n${systemAdditions}\n\nIMPORTANT INSTRUCTION: You MUST output ONLY a valid JSON object matching this exact JSON Schema. Do NOT wrap the response in markdown code blocks (\`\`\`json). Return ONLY the raw JSON object. CRITICAL: ALL strings must be properly escaped (especially double quotes \\" and backslashes \\\\ within code content).\n\nJSON Schema:\n${schemaJsonStr}`;

    let actualUserContent = userContent;
    if (lastErrorMsg) {
       actualUserContent = `${userContent}\n\nCRITICAL: Your previous response was invalid (${lastErrorMsg}). Please return your response strictly as a JSON object matching the required JSON schema provided in the system instructions. Do NOT wrap it in markdown. Do NOT use conversational text. IMPORTANT: Ensure ALL double quotes inside string values (like code content) are properly escaped with a backslash (\\").`;
    }

    const isDebug = process.env.LLM_DEBUG === 'true';

    if (isDebug) {
      logger.debug(`--- LLM INPUT [${this.config.name}] (Attempt ${retryCount + 1}) ---`);
      logAgentPrompt(this.config.name, 'SYSTEM', systemMessage);
      logAgentPrompt(this.config.name, 'USER', actualUserContent);
      logger.debug('----------------------------------');
    } else {
      logger.info(`[${this.config.name}] Executing (Attempt ${retryCount + 1})...`);
    }

    try {
      let parsed: any = null;
      let content: string | null = null;

      if (retryCount === 0 && !this.isGemini) {
        // @ts-ignore: beta types missing from some sdk versions
        const response = await this.llm.chat.completions.parse({
          model: this.config.model,
          messages: [
            { role: "system", content: systemMessage },
            { role: "user", content: actualUserContent }
          ],
          response_format: responseFormat,
        }, { signal });

        const choice = response.choices[0];
        parsed = choice?.message.parsed;
        content = choice?.message.content ?? null;
      } else {
        const response = await this.llm.chat.completions.create({
          model: this.config.model,
          messages: [
            { role: "system", content: systemMessage },
            { role: "user", content: actualUserContent }
          ],
          response_format: { type: "json_object" },
        }, { signal });

        const choice = response.choices[0];
        content = choice?.message.content ?? null;
      }

      if (!parsed && content) {
        let tempParsed: any = null;
        // BUG FIX: Prevent swallowed errors by initializing with a generic failure description
        let lastError: Error | null = new Error("No valid JSON structure extracted from LLM response.");
        
        const raw = content.trim();
        const strategies: string[] = [];
        
        strategies.push(raw);
        
        const mdMatch = raw.match(/```(json)?\s*([\s\S]*?)\s*```/i);
        if (mdMatch && mdMatch[2]) strategies.push(mdMatch[2].trim());

        const mdGreedy = raw.match(/```(json)?\s*([\s\S]*)\s*```/i);
        if (mdGreedy && mdGreedy[2]) strategies.push(mdGreedy[2].trim());
        
        // BUG FIX: Safely attempt to extract both Objects and Arrays regardless of precedence
        // to prevent bounds clashing when stray brackets exist in the text context
        const firstBrace = raw.indexOf('{');
        const lastBrace = raw.lastIndexOf('}');
        const firstBracket = raw.indexOf('[');
        const lastBracket = raw.lastIndexOf(']');
        
        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace >= firstBrace) {
            strategies.push(raw.substring(firstBrace, lastBrace + 1));
        }
        
        if (firstBracket !== -1 && lastBracket !== -1 && lastBracket >= firstBracket) {
            strategies.push(raw.substring(firstBracket, lastBracket + 1));
        }

        for (let str of strategies) {
            try {
                let cleanStr = str;
                
                cleanStr = cleanStr.replace(/(^|[^\\])\\'/g, "$1'");
                cleanStr = cleanStr.replace(/\\([^"\\\/bfnrtu])/g, "\\\\$1");
                // BUG FIX: Prevent stripping \x09 (tab) which breaks indentation in generated Python code 
                cleanStr = cleanStr.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, '');

                tempParsed = JSON.parse(cleanStr);
                parsed = schema.parse(tempParsed) as any;
                break; 
            } catch (e: any) {
                lastError = e;
            }
        }
        
        if (!parsed) {
          // BUG FIX: Accurate error contextualization (JSON syntax failure vs Zod schema failure)
          const isZodError = lastError instanceof z.ZodError || (lastError && (lastError as any).issues);
          const errorType = isZodError ? "Schema validation" : "JSON parsing";
          throw new Error(`${errorType} failed: ${lastError?.message}`);
        }
      }

      if (isDebug) {
        logger.debug(`--- LLM OUTPUT [${this.config.name}] ---`);
        logAgentResponse(this.config.name, parsed);
        logger.debug('----------------------------------');
      }

      return parsed as T;
    } catch (err: any) {
      if (signal?.aborted) {
        const abortErr = new Error(`[${this.config.name}] Execution aborted by signal.`);
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const MAX_RETRIES = 4;
      const isRateLimit = err?.status === 429 || err.message?.includes('429') || err.message?.includes('Too Many Requests');
      const isNetworkOrTimeout = err.name === 'AbortError' || err.message?.includes('aborted') || err.message?.includes('timeout') || err?.status >= 500 || isRateLimit;

      if (retryCount < MAX_RETRIES) {
        logger.warn(`⚠️ [${this.config.name}] LLM Call Failed (Attempt ${retryCount + 1}/${MAX_RETRIES + 1}). Retrying... ${err.message}`);
        
        let delayMs = 1500 * Math.pow(2, retryCount);
        if (isRateLimit) {
          delayMs = 6000 * Math.pow(2, retryCount); 
        }

        // BUG FIX: Prevent un-abortable delay leaks by mapping delay to AbortSignal
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(resolve, delayMs);
          if (signal) {
             const abortHandler = () => {
                clearTimeout(timeout);
                reject(new Error(`[${this.config.name}] Execution aborted during retry delay.`));
             };
             if (signal.aborted) {
               abortHandler();
             } else {
               signal.addEventListener('abort', abortHandler, { once: true });
             }
          }
        });

        const nextErrorMsg = isNetworkOrTimeout ? undefined : err.message;
        return this.invokeLlm(systemAdditions, userContent, schema, schemaName, signal, retryCount + 1, nextErrorMsg);
      }
      
      const failReason = isRateLimit ? 'Rate limit exceeded' : (isNetworkOrTimeout ? 'Network/Timeout error' : 'Validation/Parsing failed');
      err.message = `[${this.config.name}] ${failReason} after ${MAX_RETRIES + 1} attempts: ${err.message}`;
      throw err;
    }
  }
}