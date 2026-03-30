import winston from 'winston';
import chalk from 'chalk';
import path from 'node:path';

const { combine, timestamp, printf, colorize } = winston.format;

// Custom format for console (human-readable)
const consoleFormat = printf(({ level, message, timestamp, ...metadata }) => {
  let msg = `[${chalk.dim(timestamp)}] ${level}: ${message}`;
  
  // Pretty-print metadata if it's not empty
  if (Object.keys(metadata).length > 0 && metadata.agent) {
    const agentName = metadata.agent;
    delete metadata.agent;
    msg = `[${chalk.dim(timestamp)}] [${chalk.cyan(agentName)}] ${level}: ${message}`;
  }

  return msg;
});

// Custom format for file (more structured)
const fileFormat = printf(({ level, message, timestamp, ...metadata }) => {
  const meta = Object.keys(metadata).length > 0 ? ` ${JSON.stringify(metadata)}` : '';
  return `[${timestamp}] ${level.toUpperCase()}: ${message}${meta}`;
});

const logFile = process.env.LLM_LOG_FILE || 'log.txt';
const logLevel = process.env.LLM_LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug');

export const logger = winston.createLogger({
  level: logLevel,
  transports: [
    new winston.transports.Console({
      format: combine(
        timestamp({ format: 'HH:mm:ss' }),
        colorize(),
        consoleFormat
      ),
    }),
    new winston.transports.File({
      filename: logFile,
      format: combine(
        timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        fileFormat
      ),
    }),
  ],
});

// Special helpers for agent prompts/responses to ensure formatting
export const sanitizeContent = (content: string): string => {
  // 1. Redact markdown code blocks (```...```)
  let sanitized = content.replace(/```[\s\S]*?```/g, '[CODE BLOCK REDACTED]');
  
  // 2. Redact getWorkspaceContext style file markers: --- File: ... ---
  // Matches from the end of the header line to the next header or end of string
  sanitized = sanitized.replace(/(--- File: .*? ---\n)([\s\S]*?)(?=--- File:|$)/g, '$1[FILE CONTENT REDACTED]\n');
  
  return sanitized;
};

export const sanitizeObject = (obj: any): any => {
  if (!obj || typeof obj !== 'object') return obj;
  
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeObject(item));
  }
  
  const sanitized = { ...obj };
  for (const key in sanitized) {
    if (key === 'content' && typeof sanitized[key] === 'string') {
      sanitized[key] = '[CODE CONTENT REDACTED]';
    } else if (key === 'stdout' && typeof sanitized[key] === 'string') {
      sanitized[key] = '[STDOUT REDACTED]';
    } else if (key === 'stderr' && typeof sanitized[key] === 'string') {
      sanitized[key] = '[STDERR REDACTED]';
    } else if (typeof sanitized[key] === 'object') {
      sanitized[key] = sanitizeObject(sanitized[key]);
    }
  }
  return sanitized;
};

export const logAgentPrompt = (agentName: string, type: 'SYSTEM' | 'USER', content: string) => {
  const color = type === 'SYSTEM' ? chalk.blue : chalk.magenta;
  const sanitized = sanitizeContent(content);
  logger.debug(`${color(type)}: ${sanitized}`, { agent: agentName });
};

export const logAgentResponse = (agentName: string, content: any) => {
  const sanitized = sanitizeObject(content);
  logger.debug(`${chalk.green('RESPONSE')}: ${JSON.stringify(sanitized, null, 2)}`, { agent: agentName });
};
