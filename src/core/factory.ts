import type { IAgent } from './Agent.js';
import { PmAgent } from '../agents/PmAgent.js';
import { ArchitectAgent } from '../agents/ArchitectAgent.js';
import { DeveloperAgent } from '../agents/DeveloperAgent.js';
import { ReviewerAgent } from '../agents/ReviewerAgent.js';
import { TesterAgent } from '../agents/TesterAgent.js';
import { FixerAgent } from '../agents/FixerAgent.js';
import { RepositoryAnalyzerAgent } from '../agents/RepositoryAnalyzerAgent.js';
import { CiCdExecutorAgent } from '../agents/CiCdExecutorAgent.js';

export class AgentFactory {
  static create(role: string): IAgent {
    switch (role) {
      case 'repository_analyzer':
        return new RepositoryAnalyzerAgent();
      case 'ci_cd_executor':
        return new CiCdExecutorAgent();
      case 'pm':
        return new PmAgent();
      case 'architect':
        return new ArchitectAgent();
      case 'developer':
        return new DeveloperAgent();
      case 'reviewer':
        return new ReviewerAgent();
      case 'tester':
        return new TesterAgent();
      case 'fixer':
        return new FixerAgent();
      // BUG-T FIX: Removed dead 'deployer' case — no FSM state references it
      default:
        throw new Error(`Unknown agent role requested: ${role}`);
    }
  }
}
