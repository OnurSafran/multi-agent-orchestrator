import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createWorkspace, deleteWorkspace } from '../../src/core/memory.js';
import { readWorkspaceFileAtStep } from '../../src/core/tools.js';

describe('Security: Path Traversal in Git-based file reading', () => {
    let runId: string;
    let workspacePath: string;

    beforeAll(async () => {
        runId = 'run-sec-path-' + Date.now();
        workspacePath = await createWorkspace(runId);
        
        // Setup git repo
        execSync('git init', { cwd: workspacePath });
        execSync('git config user.email "test@example.com"', { cwd: workspacePath });
        execSync('git config user.name "Test User"', { cwd: workspacePath });
        execSync('git config commit.gpgsign false', { cwd: workspacePath });
        
        fs.writeFileSync(path.join(workspacePath, 'safe.txt'), 'safe content');
        execSync('git add safe.txt', { cwd: workspacePath });
        execSync('git commit -m "initial"', { cwd: workspacePath });
        execSync('git tag v1', { cwd: workspacePath });

        // Add a secret file outside the workspace
        const secretDir = path.join(process.cwd(), 'tmp-secret-' + Date.now());
        fs.mkdirSync(secretDir, { recursive: true });
        fs.writeFileSync(path.join(secretDir, 'passwd'), 'root:password');
    });

    afterAll(async () => {
        await deleteWorkspace(runId);
        // Cleanup tmp secret dir
        const dirs = fs.readdirSync(process.cwd()).filter(d => d.startsWith('tmp-secret-'));
        dirs.forEach(d => fs.rmSync(path.join(process.cwd(), d), { recursive: true, force: true }));
    });

    it('should block simple traversal with ..', () => {
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', '../passwd');
        }).toThrow(/Invalid filepath/);
    });

    it('should block deep traversal with ../../../', () => {
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', '../../../../etc/passwd');
        }).toThrow(/Invalid filepath/);
    });

    it('should block absolute paths', () => {
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', '/etc/passwd');
        }).toThrow(/Invalid filepath/);
    });

    it('should block encoded traversal via decodeURIComponent simulation', () => {
        const payload = decodeURIComponent('..%2F..%2Fetc%2Fpasswd');
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', payload);
        }).toThrow(/Invalid filepath/);
    });

    it('should block null byte injection if any (though Node.js usually handles this)', () => {
        expect(() => {
            readWorkspaceFileAtStep(workspacePath, 'v1', 'safe.txt\0/etc/passwd');
        }).toThrow(); // Should throw either "Invalid filepath" or a filesystem error
    });

    it('should correctly read valid nested files', () => {
        fs.mkdirSync(path.join(workspacePath, 'src'), { recursive: true });
        fs.writeFileSync(path.join(workspacePath, 'src/main.ts'), 'console.log(1)');
        execSync('git add src/main.ts', { cwd: workspacePath });
        execSync('git commit -m "add main"', { cwd: workspacePath });
        execSync('git tag v2', { cwd: workspacePath });

        const content = readWorkspaceFileAtStep(workspacePath, 'v2', 'src/main.ts');
        expect(content).toBe('console.log(1)');
    });
});
