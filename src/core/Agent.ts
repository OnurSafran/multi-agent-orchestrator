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
      timeout: 300000 // Increased timeout to 5 minutes to accommodate large code generations like tests
    };

    this.isGemini = this.config.model.toLowerCase().includes('gemini');
    
    // Clean up potential quotes and whitespace from env vars
    let globalBaseURL = process.env.LLM_BASE_URL?.trim();
    if (globalBaseURL?.startsWith('"') && globalBaseURL?.endsWith('"')) {
      globalBaseURL = globalBaseURL.slice(1, -1);
    }
    if (globalBaseURL?.startsWith("'") && globalBaseURL?.endsWith("'")) {
      globalBaseURL = globalBaseURL.slice(1, -1);
    }
    
    // Default Gemini Endpoint for Google AI Studio (OpenAI Compatibility Layer)
    const GEMINI_BASE_URL = '[https://generativelanguage.googleapis.com/v1beta/openai/](https://generativelanguage.googleapis.com/v1beta/openai/)';
    
    options.baseURL = this.config.baseURL;
    if (!options.baseURL) {
      if (this.isGemini) {
        // Use Gemini URL unless the globalBaseURL is explicitly a custom Gemini proxy
        options.baseURL = globalBaseURL?.includes('generativelanguage') ? globalBaseURL : GEMINI_BASE_URL;
      } else {
        options.baseURL = globalBaseURL;
      }
    }

    // CRITICAL FIX 1: The OpenAI SDK drops the last path segment if there is no trailing slash.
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
      logger.error(`[Agent] Missing API Key for model ${this.config.model}. Please set GEMINI_API_KEY or LLM_API_KEY in your .env file.`);
    }

    this.llm = new OpenAI(options);
  }

  abstract execute(context: RunContext, signal?: AbortSignal, onLog?: (chunk: string) => void): Promise<any>;

  protected assemblePrompt(context: RunContext, customInstructions: string = ''): string {
    let prompt = customInstructions || `User Prompt: ${context.originalPrompt}`;
    
    if (!customInstructions && context.pmOutput) {
      prompt += `\n\nSelected Story: ${context.selectedStoryIndex !== undefined ? JSON.stringify(context.pmOutput.stories[context.selectedStoryIndex]) : 'N/A'}`;
    }

    return prompt;
  }

  protected async invokeLlm<T>(systemAdditions: string, userContent: string, schema: z.ZodType<T>, schemaName: string, signal?: AbortSignal, retryCount = 0): Promise<T> {
    const responseFormat = zodResponseFormat(schema, schemaName);
    const schemaJsonStr = JSON.stringify(responseFormat.json_schema.schema, null, 2);
    
    // CRITICAL FIX: Explicitly inject the Zod schema and strictly enforce escaping string codes to prevent LLM JSON breakage.
    const systemMessage = `${this.config.systemPrompt}\n${systemAdditions}\n\nIMPORTANT INSTRUCTION: You MUST output ONLY a valid JSON object matching this exact JSON Schema. Do NOT wrap the response in markdown code blocks (\`\`\`json). Return ONLY the raw JSON object. CRITICAL: ALL strings must be properly escaped (especially double quotes \\" and backslashes \\\\ within code content).\n\nJSON Schema:\n${schemaJsonStr}`;

    const isDebug = process.env.LLM_DEBUG === 'true';

    if (isDebug) {
      logger.debug(`--- LLM INPUT [${this.config.name}] (Attempt ${retryCount + 1}) ---`);
      logAgentPrompt(this.config.name, 'SYSTEM', systemMessage);
      logAgentPrompt(this.config.name, 'USER', userContent);
      logger.debug('----------------------------------');
    } else {
      logger.info(`[${this.config.name}] Executing (Attempt ${retryCount + 1})...`);
    }

    try {
      let parsed: any = null;
      let content: string | null = null;

      if (retryCount === 0 && !this.isGemini) {
        // Attempt 1: Strict Structured Outputs for fully compatible OpenAI endpoints
        // @ts-ignore: beta types missing from some sdk versions
        const response = await this.llm.chat.completions.parse({
          model: this.config.model,
          messages: [
            { role: "system", content: systemMessage },
            { role: "user", content: userContent }
          ],
          response_format: responseFormat,
        }, { signal });

        const choice = response.choices[0];
        parsed = choice?.message.parsed;
        content = choice?.message.content ?? null;
      } else {
        // Fallback to standard json_object for retries OR if it's a Gemini model
        const response = await this.llm.chat.completions.create({
          model: this.config.model,
          messages: [
            { role: "system", content: systemMessage },
            { role: "user", content: userContent }
          ],
          response_format: { type: "json_object" },
        }, { signal });

        const choice = response.choices[0];
        content = choice?.message.content ?? null;
      }

      if (!parsed && content) {
        let tempParsed: any = null;
        let lastError: Error | null = null;
        
        const raw = content.trim();
        const strategies: string[] = [];
        
        // Strategy 1: The raw string as outputted
        strategies.push(raw);
        
        // Strategy 2: Non-greedy markdown extraction
        const mdMatch = raw.match(/```(json)?\s*([\s\S]*?)\s*```/i);
        if (mdMatch && mdMatch[1]) strategies.push(mdMatch[1].trim());

        // Strategy 3: Greedy markdown extraction 
        // CRITICAL BUG FIX: Helps prevent truncation if the LLM puts inner markdown blocks inside its code strings
        const mdGreedy = raw.match(/```(json)?\s*([\s\S]*)\s*```/i);
        if (mdGreedy && mdGreedy[1]) strategies.push(mdGreedy[1].trim());
        
        // Strategy 4: Largest brace/bracket extraction
        const firstBrace = raw.indexOf('{');
        const lastBrace = raw.lastIndexOf('}');
        const firstBracket = raw.indexOf('[');
        const lastBracket = raw.lastIndexOf(']');
        
        let startObj = firstBrace !== -1 ? firstBrace : Infinity;
        let startArr = firstBracket !== -1 ? firstBracket : Infinity;
        let start = Math.min(startObj, startArr);
        
        let endObj = lastBrace;
        let endArr = lastBracket;
        let end = Math.max(endObj, endArr);

        if (start !== Infinity && end !== -1 && end >= start) {
            strategies.push(raw.substring(start, end + 1));
        }

        // Cycle through extraction strategies. Break as soon as one parses/validates successfully.
        for (let str of strategies) {
            try {
                let cleanStr = str;
                
                // Address invalid escaped single quotes that break JSON.parse
                cleanStr = cleanStr.replace(/(?<!\\)\\'/g, "'");
                
                // Fix invalid JSON escapes (e.g. \w, \d) that LLMs frequently output in code blocks
                cleanStr = cleanStr.replace(/\\([^"\\\/bfnrtu])/g, "\\\\$1");
                
                // Remove any invisible control characters that might break JSON.parse
                cleanStr = cleanStr.replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, '');

                tempParsed = JSON.parse(cleanStr);
                parsed = schema.parse(tempParsed) as any;
                break; 
            } catch (e: any) {
                lastError = e;
            }
        }
        
        if (!parsed) {
          throw new Error(`Zod validation failed: ${lastError?.message}`);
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
        
        // Exponential backoff to handle rate limits appropriately
        let delayMs = 1500 * Math.pow(2, retryCount); // 1.5s, 3s, 6s, 12s
        if (isRateLimit) {
          delayMs = 6000 * Math.pow(2, retryCount); // 6s, 12s, 24s, 48s
        }
        await new Promise(res => setTimeout(res, delayMs));

        // CRITICAL BUG FIX: Instruct the LLM on how to resolve unescaped JSON strings if we hit a JSON validation error loop
        const retryPrompt = isNetworkOrTimeout ? userContent : `${userContent}\n\nCRITICAL: Your previous response was invalid (${err.message}). Please return your response strictly as a JSON object matching the required JSON schema provided in the system instructions. Do NOT wrap it in markdown. Do NOT use conversational text. IMPORTANT: Ensure ALL double quotes inside string values (like code content) are properly escaped with a backslash (\\").`;
        
        return this.invokeLlm(systemAdditions, retryPrompt, schema, schemaName, signal, retryCount + 1);
      }
      
      // CRITICAL FIX: Report accurate error reasons instead of defaulting to 'Schema validation failed' on 429s
      err.message = `[${this.config.name}] ${isRateLimit ? 'Rate limit exceeded' : 'Schema validation failed'} after ${MAX_RETRIES + 1} attempts: ${err.message}`;
      throw err;
    }
  }
}