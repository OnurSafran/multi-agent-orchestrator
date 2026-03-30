import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { z } from 'zod';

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

import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function loadAgentConfig(agentId: string): AgentConfig {
  const configPath = path.resolve(__dirname, '../../docs/agents', `${agentId}.md`);
  
  if (!fs.existsSync(configPath)) {
    throw new Error(`Agent configuration not found: ${configPath}`);
  }

  const content = fs.readFileSync(configPath, 'utf-8');
  
  // Extract YAML block from markdown
  const yamlMatch = content.match(/```yaml\s*\n([\s\S]*?)\n```/i);
  if (!yamlMatch || !yamlMatch[1]) {
    throw new Error(`Failed to extract YAML from: ${configPath}`);
  }

  const parsedYaml = yaml.parse(yamlMatch[1]);
  return AgentConfigSchema.parse(parsedYaml);
}


