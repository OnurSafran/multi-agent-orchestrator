import { describe, it, expect, vi } from 'vitest';
import { AgentFactory } from '@/core/factory.js';

vi.mock('@/core/registry.js', () => ({
    AgentRegistry: {
        getAgent: vi.fn().mockReturnValue({ config: { model: 'm1' } }),
    }
}));

// Mock all agent classes to avoid side effects
vi.mock('@/agents/PmAgent.js', () => ({ PmAgent: class {} }));
vi.mock('@/agents/ArchitectAgent.js', () => ({ ArchitectAgent: class {} }));
vi.mock('@/agents/DeveloperAgent.js', () => ({ DeveloperAgent: class {} }));
vi.mock('@/agents/ReviewerAgent.js', () => ({ ReviewerAgent: class {} }));
vi.mock('@/agents/TesterAgent.js', () => ({ TesterAgent: class {} }));
vi.mock('@/agents/FixerAgent.js', () => ({ FixerAgent: class {} }));
vi.mock('@/agents/CiCdExecutorAgent.js', () => ({ CiCdExecutorAgent: class {} }));
vi.mock('@/agents/RepositoryAnalyzerAgent.js', () => ({ RepositoryAnalyzerAgent: class {} }));

describe('AgentFactory', () => {
    it('should create every agent type', () => {
        const types = [
            'pm', 'architect', 'developer', 'reviewer', 
            'tester', 'fixer', 'ci_cd_executor',
            'repository_analyzer'
        ];
        
        types.forEach(type => {
            const agent = AgentFactory.create(type as any);
            expect(agent).toBeDefined();
        });
    });

    it('should throw on unknown agent type', () => {
        expect(() => AgentFactory.create('unknown' as any)).toThrow();
    });
});
