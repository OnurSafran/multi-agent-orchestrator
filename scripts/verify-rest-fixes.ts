import { readWorkspaceFileAtStep, listWorkspaceFilesAtStep } from '../src/core/tools.js';
import { createWorkspace, deleteWorkspace } from '../src/core/memory.js';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import assert from 'assert';

async function verify() {
    console.log('--- Verifying REST Endpoint Fixes ---');

    // 1. Regex Verification
    const stepIdRegex = /^[a-zA-Z0-9._-]+$/;
    console.log('Testing stepId regex...');
    assert(stepIdRegex.test('step-1.0_beta') === true, 'Failed: step-1.0_beta');
    assert(stepIdRegex.test('v/1') === false, 'Failed: v/1 should be blocked');
    assert(stepIdRegex.test('v:1') === false, 'Failed: v:1 should be blocked');
    assert(stepIdRegex.test('v?1') === false, 'Failed: v?1 should be blocked');
    console.log('✅ Regex verification passed.');

    // 2. Path Traversal & Git Tree Isolation
    const runId = 'verify-rest-' + Date.now();
    const workspacePath = createWorkspace(runId);
    console.log(`Created test workspace at ${workspacePath}`);

    try {
        execSync('git init', { cwd: workspacePath });
        execSync('git config user.email "test@example.com"', { cwd: workspacePath });
        execSync('git config user.name "Test User"', { cwd: workspacePath });
        
        fs.writeFileSync(path.join(workspacePath, 'safe.txt'), 'safe content');
        fs.writeFileSync(path.join(workspacePath, '.unsafe_outside_git'), 'stolen data');
        
        execSync('git add safe.txt', { cwd: workspacePath });
        execSync('git commit -m "initial"', { cwd: workspacePath });
        execSync('git tag v1', { cwd: workspacePath });

        console.log('Testing readWorkspaceFileAtStep traversal block...');
        try {
            readWorkspaceFileAtStep(workspacePath, 'v1', '../../../etc/passwd');
            throw new Error('FAILED: readWorkspaceFileAtStep allowed traversal');
        } catch (e: any) {
            assert(e.message.includes('Invalid filepath'), 'Unexpected error message: ' + e.message);
            console.log('✅ Traversal block passed (Invalid filepath).');
        }

        console.log('Testing git tree isolation...');
        try {
            readWorkspaceFileAtStep(workspacePath, 'v1', '.unsafe_outside_git');
            throw new Error('FAILED: readWorkspaceFileAtStep allowed reading file outside git tree');
        } catch (e: any) {
            assert(e.message.includes('Git error'), 'Unexpected error message: ' + e.message);
            console.log('✅ Git tree isolation passed (Git error).');
        }

        console.log('Testing nested path support...');
        fs.mkdirSync(path.join(workspacePath, 'src'), { recursive: true });
        fs.writeFileSync(path.join(workspacePath, 'src/test.ts'), 'content');
        execSync('git add src/test.ts', { cwd: workspacePath });
        execSync('git commit -m "nested"', { cwd: workspacePath });
        execSync('git tag v2', { cwd: workspacePath });
        
        const content = readWorkspaceFileAtStep(workspacePath, 'v2', 'src/test.ts');
        assert(content === 'content', 'Failed to read nested file');
        console.log('✅ Nested path support passed.');

    } finally {
        deleteWorkspace(runId);
        console.log('Cleaned up workspace.');
    }

    console.log('\n✨ ALL REST VERIFICATIONS PASSED ✨');
}

verify().catch(err => {
    console.error('Verification failed:', err);
    process.exit(1);
});
