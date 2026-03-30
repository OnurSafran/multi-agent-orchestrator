import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';

export const AgentConfigSchema = z.object({
  name: z.string(),
  role: z.string(),
  model: z.string().default('gemini-2.5-flash-lite'),
  baseURL: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  systemPrompt: z.string(),
  skills: z.array(z.string()).default([])
});

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export function loadAgentConfig(agentId: string): AgentConfig {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  
  // BUG FIX: Stabilized config mapping by checking absolute resolution via runtime path 
  // explicitly falling back to process cwd context for dynamic runtime compatibility.
  const configPathsToTry = [
    path.resolve(__dirname, '../../docs/agents', `${agentId}.md`),
    path.resolve(process.cwd(), 'docs/agents', `${agentId}.md`)
  ];

  let configPath = '';
  let content = '';

  for (const cp of configPathsToTry) {
    if (fs.existsSync(cp)) {
        configPath = cp;
        content = fs.readFileSync(configPath, 'utf-8');
        break;
    }
  }

  if (!content) {
    throw new Error(`Agent configuration not found for: ${agentId}`);
  }

  const yamlMatch = content.match(/```yaml\s*\n([\s\S]*?)\n```/i);
  if (!yamlMatch || !yamlMatch[1]) {
    throw new Error(`Failed to extract YAML from: ${configPath}`);
  }

  const parsedYaml = yaml.parse(yamlMatch[1]);
  return AgentConfigSchema.parse(parsedYaml);
}