import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { db } from '../src/core/db.js';
import { createWorkspace, deleteWorkspace } from '../src/core/memory.js';
import fs from 'node:fs';
import path from 'path';
import { execSync } from 'child_process';
import { 
  readWorkspaceFileAtStep, 
  listWorkspaceFilesAtStep,
  writeToWorkspace
} from '../src/core/tools.js';

// Mock server for testing endpoints
// In a real scenario, we might want to start the actual server.ts
// but it imports many things and starts a websocket server.
// Let's create a minimal express app with the same routes for testing.

const app = express();
app.use(express.json());

// Helper to simulate the routes in server.ts (isolated from DB for pure logic testing)
// In some tests we will use the actual DB if needed.

describe('REST Endpoints Audit', () => {
    
    it('should NOT allow characters outside intended set in stepId', () => {
        const regex = /^[a-zA-Z0-9._-]+$/;
        
        expect(regex.test('step-1.0_beta')).toBe(true);
        expect(regex.test('v.1.2.3')).toBe(true);
        
        // These SHOULD NOW FAIL with the fix [._-]
        expect(regex.test('v/1')).toBe(false); 
        expect(regex.test('v:1')).toBe(false); 
        expect(regex.test('v?1')).toBe(false); 
        expect(regex.test('v@1')).toBe(false); 
        expect(regex.test('v[1')).toBe(false);
    });

    it('should fail if runId format is invalid', async () => {
        const runIdRegex = /^run-[a-z0-9-]+$/;
        expect(runIdRegex.test('not-a-run-id')).toBe(false);
        expect(runIdRegex.test('run-valid-123')).toBe(true);
    });
});

describe('REST Security - Path Traversal (Integration)', () => {
    let runId: string;
    let workspacePath: string;

    beforeAll(async () => {
        runId = 'run-test-security-' + Date.now();
        workspacePath = await createWorkspace(runId);
        
        // Setup git repo
        execSync('git init', { cwd: workspacePath });
        execSync('git config user.email "test@example.com"', { cwd: workspacePath });
        execSync('git config user.name "Test User"', { cwd: workspacePath });
        execSync('git config commit.gpgsign false', { cwd: workspacePath }); // Disable GPG signing
        
        fs.writeFileSync(path.join(workspacePath, 'file1.txt'), 'content1');
        
        // Create a secret file OUTSIDE the git tree (but in workspace) to test git show's isolation
        fs.writeFileSync(path.join(workspacePath, '.secret_outside_git'), 'stolen_data');
        
        execSync('git add file1.txt', { cwd: workspacePath });
        execSync('git commit -m "initial" --no-gpg-sign', { cwd: workspacePath });
        execSync('git tag v1', { cwd: workspacePath });

        // Add to DB
        await db.run.create({
            data: {
                id: runId,
                projectName: 'Security Test',
                originalPrompt: 'test',
                workspacePath,
                status: 'running',
                currentStep: 'idle',
                context: {}
            }
        });
    });

    afterAll(async () => {
        try {
            await db.run.delete({ where: { id: runId } });
        } catch {}
        await deleteWorkspace(runId);
    });
    
    it('readWorkspaceFileAtStep should block traversal escaping git tree', () => {
        
        // 1. Explicit traversal in path
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', '../../../etc/passwd');
        }).toThrow(/Invalid filepath/);

        // 2. Trying to read a file that exists in the workspace but NOT in the git tree at that tag
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', '.secret_outside_git');
        }).toThrow(/Git error/); // git show v1:.secret_outside_git fails
    });

    it('readWorkspaceFileAtStep should handle nested paths correctly', () => {
        
        fs.mkdirSync(path.join(workspacePath, 'src'), { recursive: true });
        fs.writeFileSync(path.join(workspacePath, 'src/app.ts'), 'console.log("hello")');
        execSync('git add src/app.ts', { cwd: workspacePath });
        execSync('git commit -m "add app"', { cwd: workspacePath });
        execSync('git tag v2', { cwd: workspacePath });

        const content = readWorkspaceFileAtStep(workspacePath, 'v2', 'src/app.ts');
        expect(content).toContain('console.log("hello")');
    });

    it('listWorkspaceFilesAtStep should return only files in the tree', () => {
        const files = listWorkspaceFilesAtStep(workspacePath, 'v1');
        expect(files).toContain('file1.txt');
        expect(files).not.toContain('.secret_outside_git');
        expect(files.length).toBe(1);
    });
});
