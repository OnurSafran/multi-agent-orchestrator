import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { logger } from './logger.js';

export function writeToWorkspace(workspacePath: string, filepath: string, content: string): void {
  const safePath = path.resolve(workspacePath, filepath);
  const relative = path.relative(workspacePath, safePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Invalid filepath ${filepath}`);
  }
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  fs.writeFileSync(safePath, content, 'utf8');
}

export function listWorkspaceFiles(workspacePath: string): { filepath: string, content: string }[] {
  const results: { filepath: string, content: string }[] = [];
  let modifiedFiles: string[] = [];
  
  // CRITICAL BUG FIX: Use both uncommitted diffs AND the last commit diff independently.
  // If HEAD~1 throws on the first commit, we still preserve the uncommitted file capture.
  try {
    const uncommitted = execSync('git diff --name-only HEAD', { cwd: workspacePath }).toString().trim();
    if (uncommitted) modifiedFiles.push(...uncommitted.split('\n'));
  } catch (e) { }

  try {
    const committed = execSync('git diff --name-only HEAD~1 HEAD', { cwd: workspacePath }).toString().trim();
    if (committed) modifiedFiles.push(...committed.split('\n'));
  } catch (e) { }

  modifiedFiles = [...new Set(modifiedFiles)].filter(Boolean);

  function walk(dir: string) {
    const files = fs.readdirSync(dir);
    for (const file of files) {
      if (file === '.git' || file === 'node_modules') continue;
      const fullPath = path.join(dir, file);
      let stat;
      try {
        stat = fs.statSync(fullPath);
      } catch (err) {
        logger.warn(`[listWorkspaceFiles] Failed to stat file, skipping: ${fullPath}`);
        continue;
      }

      if (stat.isDirectory()) {
        walk(fullPath);
      } else {
        const relativePath = path.relative(workspacePath, fullPath);

        const posixRelativePath = relativePath.split(path.sep).join('/');
        const isModified = modifiedFiles.includes(posixRelativePath);
        
        const isLikelyBinary = /\.(jpg|jpeg|png|gif|zip|exe|dll|so|pdf|woff|woff2|ttf|eot|mp4|webm|wav|mp3|ogg)$/i.test(file);

        if (isLikelyBinary) {
          logger.debug(`[listWorkspaceFiles] Skipping binary file: ${relativePath}`);
          continue;
        }

        if (!isModified && stat.size > 100 * 1024) {
          logger.debug(`[listWorkspaceFiles] Skipping large unmodified file: ${relativePath}`);
          continue;
        }

        const content = fs.readFileSync(fullPath, 'utf8');
        // FIX: Always return POSIX paths so the LLM doesn't break string matching rules
        results.push({ filepath: posixRelativePath, content });
      }
    }
  }

  if (fs.existsSync(workspacePath)) {
    walk(workspacePath);
  }
  return results;
}

export function getSpecificFilesContext(workspacePath: string, filePaths: string[]): string {
  const allFiles = listWorkspaceFiles(workspacePath);
  if (allFiles.length === 0) return "Workspace is currently empty.";
  let context = "Current Workspace Structure:\n";
  allFiles.forEach(f => context += `- ${f.filepath}\n`);
  if (filePaths.length === 0) return context;
  context += "\nTargeted File Contents:\n";
  const uniquePaths = Array.from(new Set(filePaths));
  for (const target of uniquePaths) {
    const file = allFiles.find(f => f.filepath === target);
    if (file) {
      context += `\n--- File: ${file.filepath} ---\n${file.content}\n`;
    } else {
      const safePath = path.resolve(workspacePath, target);
      const relative = path.relative(workspacePath, safePath);
      if (!relative.startsWith('..') && !path.isAbsolute(relative) && fs.existsSync(safePath)) {
        let stat;
        try {
          stat = fs.statSync(safePath);
        } catch (err) {
          continue;
        }

        if (!stat.isFile()) continue;

        const isLikelyBinary = /\.(jpg|jpeg|png|gif|zip|exe|dll|so|pdf|woff|woff2|ttf|eot|mp4|webm|wav|mp3|ogg)$/i.test(relative);
        const posixRelative = relative.split(path.sep).join('/');

        if (isLikelyBinary) {
           context += `\n--- File: ${posixRelative} ---\n[Binary file skipped]\n`;
        } else if (stat.size <= 500 * 1024) {
          const content = fs.readFileSync(safePath, 'utf8');
          context += `\n--- File: ${posixRelative} ---\n${content}\n`;
        } else {
          context += `\n--- File: ${posixRelative} ---\n[File exceeds maximum readable size for injection]\n`;
        }
      }
    }
  }
  return context;
}

export function getWorkspaceContext(workspacePath: string): string {
  const files = listWorkspaceFiles(workspacePath);
  if (files.length === 0) return "Workspace is currently empty.";
  let context = "Current Workspace Structure:\n";
  files.forEach(f => context += `- ${f.filepath}\n`);
  context += "\nFile Contents:\n";
  for (const file of files) {
    context += `\n--- File: ${file.filepath} ---\n${file.content}\n`;
  }
  return context;
}

export function readFromWorkspace(workspacePath: string, filepath: string): string {
  const safePath = path.resolve(workspacePath, filepath);
  const relative = path.relative(workspacePath, safePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return '';
  }
  if (fs.existsSync(safePath)) {
    return fs.readFileSync(safePath, 'utf8');
  }
  return '';
}

export function getDiffFromHashes(workspacePath: string, baseHash: string, latestHash: string): string {
  try {
    return execSync(`git diff ${baseHash}..${latestHash}`, { cwd: workspacePath, maxBuffer: 1024 * 1024 }).toString();
  } catch (e: any) {
    logger.error(`[getDiffFromHashes] Failed: ${e.stderr?.toString() || e.message}`);
    return '';
  }
}

export function getGitDiff(workspacePath: string): string {
  try {
    const firstCommitOutput = execSync('git rev-list --max-parents=0 HEAD', { cwd: workspacePath }).toString().trim();
    if (!firstCommitOutput) {
      return 'No commits found in the repository.';
    }
    const firstCommit = firstCommitOutput.split('\n')[0];
    return execSync(`git diff ${firstCommit}..HEAD`, { cwd: workspacePath, maxBuffer: 1024 * 1024 * 5 }).toString();
  } catch (e: any) {
    if (e.message?.includes("fatal: ambiguous argument 'HEAD': unknown revision")) {
      return 'Repository is initialized but has no commits yet.';
    }
    logger.error(`[getGitDiff] Failed: ${e.stderr?.toString() || e.message}`);
    return '';
  }
}

export function listWorkspaceFilesAtStep(workspacePath: string, stepId: string): string[] {
  try {
    const child = spawnSync('git', ['ls-tree', '-r', '--name-only', stepId], { cwd: workspacePath });
    if (child.status !== 0) {
      throw new Error(`Git error: ${child.stderr.toString()}`);
    }

    const output = child.stdout.toString().trim();
    if (!output) return [];
    return output.split('\n').filter(f => !f.startsWith('.git') && !/\.(jpg|jpeg|png|gif|zip|exe|dll|so|pdf|woff|woff2|ttf|eot|mp4|webm|wav|mp3|ogg)$/i.test(f));

  } catch (e: any) {
    logger.error(`[listWorkspaceFilesAtStep] Failed matching ${stepId}: ${e.message}`);
    throw e;
  }
}

export function readWorkspaceFileAtStep(workspacePath: string, stepId: string, filepath: string): string {
  try {
    const normalizedPath = path.normalize(filepath);
    if (path.isAbsolute(normalizedPath) || normalizedPath.split(path.sep).includes('..') || filepath.includes('\x00')) {
      throw new Error(`Invalid filepath: ${filepath}`);
    }

    // FIX: Git strict internal file fetching format mandates POSIX forward-slashes (/). 
    // This fixes issues caused on Windows environments utilizing (\) separators.
    const gitPath = normalizedPath.split(path.sep).join('/');
    
    const child = spawnSync('git', ['show', `${stepId}:${gitPath}`], {
      cwd: workspacePath,
      maxBuffer: 1024 * 1024 * 5
    });

    if (child.status !== 0) {
      throw new Error(`Git error: ${child.stderr.toString()}`);
    }

    return child.stdout.toString();

  } catch (e: any) {
    if (e.message.includes('Invalid filepath')) {
      logger.warn(`[readWorkspaceFileAtStep] ${e.message}`);
    } else {
      logger.error(`[readWorkspaceFileAtStep] Failed to read ${filepath} at ${stepId}: ${e.message}`);
    }
    throw e;
  }
}