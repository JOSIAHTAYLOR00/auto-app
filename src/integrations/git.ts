/**
 * Git Integration
 * Provides git operations for experiment isolation and version control
 */

import { simpleGit, SimpleGit, SimpleGitOptions, StatusResult } from 'simple-git';
import { existsSync } from 'node:fs';
import {
  GitNotFoundError,
  GitBranchError,
  GitDirtyWorkingTreeError,
} from '../core/errors.js';
import { componentLogger, type Logger } from '../core/logger.js';
import type { FileChange } from '../core/types.js';

// ============================================================================
// Types
// ============================================================================

export interface GitConfig {
  basePath: string;
  branchPrefix?: string;
  remote?: string;
}

export interface BranchInfo {
  name: string;
  current: boolean;
  commit: string;
  tracking?: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  date: Date;
}

export interface DiffSummary {
  files: DiffFile[];
  insertions: number;
  deletions: number;
  changed: number;
}

export interface DiffFile {
  path: string;
  insertions: number;
  deletions: number;
  binary: boolean;
}

// ============================================================================
// GitManager Class
// ============================================================================

export class GitManager {
  private readonly git: SimpleGit;
  private readonly config: GitConfig;
  private readonly logger: Logger;

  constructor(config: GitConfig, logger?: Logger) {
    this.config = {
      ...config,
      branchPrefix: config.branchPrefix ?? 'asef/exp/',
      remote: config.remote ?? 'origin',
    };

    this.logger = logger ?? componentLogger('git');

    // Validate path exists
    if (!existsSync(this.config.basePath)) {
      throw new GitNotFoundError(this.config.basePath);
    }

    const gitOptions: Partial<SimpleGitOptions> = {
      baseDir: this.config.basePath,
      binary: 'git',
      maxConcurrentProcesses: 6,
    };

    this.git = simpleGit(gitOptions);
  }

  // ==========================================================================
  // Repository Information
  // ==========================================================================

  /**
   * Check if the path is a git repository
   */
  async isRepo(): Promise<boolean> {
    try {
      await this.git.status();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get current branch name
   */
  async getCurrentBranch(): Promise<string> {
    const status = await this.git.status();
    return status.current ?? 'HEAD';
  }

  /**
   * Get repository status
   */
  async getStatus(): Promise<StatusResult> {
    return this.git.status();
  }

  /**
   * Check if working tree is clean
   */
  async isClean(): Promise<boolean> {
    const status = await this.git.status();
    return status.isClean();
  }

  /**
   * Get list of all branches
   */
  async listBranches(): Promise<BranchInfo[]> {
    const result = await this.git.branch(['-a', '-v']);
    return Object.entries(result.branches).map(([name, branch]) => ({
      name,
      current: branch.current,
      commit: branch.commit,
      tracking: branch.label, // Use label for tracking info if available
    }));
  }

  /**
   * Get recent commits
   */
  async getRecentCommits(count: number = 10): Promise<CommitInfo[]> {
    const log = await this.git.log({ maxCount: count });
    return log.all.map((entry) => ({
      hash: entry.hash,
      shortHash: entry.hash.substring(0, 7),
      message: entry.message,
      author: entry.author_name,
      date: new Date(entry.date),
    }));
  }

  // ==========================================================================
  // Branch Operations
  // ==========================================================================

  /**
   * Create a new experiment branch
   */
  async createExperimentBranch(experimentId: string, baseBranch?: string): Promise<string> {
    const branchName = `${this.config.branchPrefix}${experimentId}`;
    const base = baseBranch ?? (await this.getCurrentBranch());

    this.logger.debug('Creating experiment branch', { branchName, base });

    try {
      // Create branch from base
      await this.git.checkoutBranch(branchName, base);
      return branchName;
    } catch (error) {
      throw new GitBranchError(
        `Failed to create branch ${branchName}: ${error instanceof Error ? error.message : String(error)}`,
        branchName
      );
    }
  }

  /**
   * Switch to a branch
   */
  async checkout(branch: string): Promise<void> {
    this.logger.debug('Checking out branch', { branch });

    try {
      await this.git.checkout(branch);
    } catch (error) {
      throw new GitBranchError(
        `Failed to checkout ${branch}: ${error instanceof Error ? error.message : String(error)}`,
        branch
      );
    }
  }

  /**
   * Delete a branch
   */
  async deleteBranch(branch: string, force: boolean = false): Promise<void> {
    this.logger.debug('Deleting branch', { branch, force });

    try {
      await this.git.deleteLocalBranch(branch, force);
    } catch (error) {
      throw new GitBranchError(
        `Failed to delete ${branch}: ${error instanceof Error ? error.message : String(error)}`,
        branch
      );
    }
  }

  /**
   * Merge a branch into the current branch
   */
  async merge(branch: string, message?: string): Promise<void> {
    this.logger.debug('Merging branch', { branch, message });

    try {
      if (message) {
        await this.git.merge([branch, '-m', message]);
      } else {
        await this.git.merge([branch]);
      }
    } catch (error) {
      throw new GitBranchError(
        `Failed to merge ${branch}: ${error instanceof Error ? error.message : String(error)}`,
        branch
      );
    }
  }

  /**
   * Check if a branch exists
   */
  async branchExists(branch: string): Promise<boolean> {
    const branches = await this.git.branch();
    return branches.all.includes(branch);
  }

  // ==========================================================================
  // Commit Operations
  // ==========================================================================

  /**
   * Stage files
   */
  async add(files: string | string[]): Promise<void> {
    await this.git.add(files);
  }

  /**
   * Stage all changes
   */
  async addAll(): Promise<void> {
    await this.git.add('.');
  }

  /**
   * Create a commit
   */
  async commit(message: string): Promise<string> {
    this.logger.debug('Creating commit', { message: message.substring(0, 50) });

    const result = await this.git.commit(message);
    return result.commit;
  }

  /**
   * Reset to a specific commit
   */
  async reset(target: string = 'HEAD', mode: 'soft' | 'mixed' | 'hard' = 'mixed'): Promise<void> {
    this.logger.debug('Resetting', { target, mode });
    await this.git.reset([`--${mode}`, target]);
  }

  /**
   * Stash changes
   */
  async stash(message?: string): Promise<void> {
    if (message) {
      await this.git.stash(['push', '-m', message]);
    } else {
      await this.git.stash();
    }
  }

  /**
   * Pop stash
   */
  async stashPop(): Promise<void> {
    await this.git.stash(['pop']);
  }

  // ==========================================================================
  // Diff Operations
  // ==========================================================================

  /**
   * Get diff between branches or commits
   */
  async diff(from: string, to?: string): Promise<DiffSummary> {
    const args = to ? [from, to] : [from];
    const result = await this.git.diffSummary(args);

    return {
      files: result.files.map((f) => ({
        path: f.file,
        insertions: 'insertions' in f ? f.insertions : 0,
        deletions: 'deletions' in f ? f.deletions : 0,
        binary: f.binary,
      })),
      insertions: result.insertions,
      deletions: result.deletions,
      changed: result.changed,
    };
  }

  /**
   * Get detailed diff for specific files
   */
  async diffFiles(files: string[], from?: string, to?: string): Promise<string> {
    const args = ['--no-color'];
    if (from) args.push(from);
    if (to) args.push(to);
    args.push('--', ...files);

    return this.git.diff(args);
  }

  /**
   * Get uncommitted changes
   */
  async getUncommittedChanges(): Promise<FileChange[]> {
    const status = await this.git.status();
    const changes: FileChange[] = [];

    // New files
    for (const file of status.not_added) {
      changes.push({ path: file, type: 'create' });
    }

    // Modified files
    for (const file of status.modified) {
      changes.push({ path: file, type: 'modify' });
    }

    // Deleted files
    for (const file of status.deleted) {
      changes.push({ path: file, type: 'delete' });
    }

    // Staged files
    for (const file of status.staged) {
      if (!changes.find((c) => c.path === file)) {
        changes.push({ path: file, type: 'modify' });
      }
    }

    return changes;
  }

  // ==========================================================================
  // Experiment Branch Management
  // ==========================================================================

  /**
   * List all experiment branches
   */
  async listExperimentBranches(): Promise<string[]> {
    const branches = await this.git.branch();
    return branches.all.filter((b) => b.startsWith(this.config.branchPrefix!));
  }

  /**
   * Clean up experiment branches
   */
  async cleanupExperimentBranches(olderThanDays?: number): Promise<string[]> {
    const experimentBranches = await this.listExperimentBranches();
    const currentBranch = await this.getCurrentBranch();
    const deleted: string[] = [];

    for (const branch of experimentBranches) {
      // Don't delete current branch
      if (branch === currentBranch) continue;

      try {
        // If olderThanDays specified, check branch age
        if (olderThanDays !== undefined) {
          const log = await this.git.log({ maxCount: 1, [branch]: null });
          if (log.latest) {
            const branchDate = new Date(log.latest.date);
            const ageInDays = (Date.now() - branchDate.getTime()) / (1000 * 60 * 60 * 24);
            if (ageInDays < olderThanDays) continue;
          }
        }

        await this.deleteBranch(branch, true);
        deleted.push(branch);
      } catch (error) {
        this.logger.warn(`Failed to delete branch ${branch}`, { error });
      }
    }

    return deleted;
  }

  // ==========================================================================
  // Clone Operations
  // ==========================================================================

  /**
   * Clone a repository
   */
  static async clone(repoUrl: string, targetPath: string, options?: { branch?: string }): Promise<GitManager> {
    const git = simpleGit();

    await git.clone(repoUrl, targetPath, options?.branch ? ['--branch', options.branch] : []);

    return new GitManager({ basePath: targetPath });
  }

  /**
   * Clone the current repo to a temporary directory
   */
  async cloneToTemp(tempDir: string): Promise<GitManager> {
    this.logger.debug('Cloning to temp directory', { tempDir });

    // Use local clone
    await this.git.clone(this.config.basePath, tempDir, ['--local']);

    return new GitManager({ basePath: tempDir });
  }

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  /**
   * Get the repository root path
   */
  async getRoot(): Promise<string> {
    const root = await this.git.revparse(['--show-toplevel']);
    return root.trim();
  }

  /**
   * Ensure working tree is clean, throw if not
   */
  async ensureClean(): Promise<void> {
    if (!(await this.isClean())) {
      throw new GitDirtyWorkingTreeError(this.config.basePath);
    }
  }

  /**
   * Get file content at a specific revision
   */
  async getFileAtRevision(filePath: string, revision: string = 'HEAD'): Promise<string> {
    return this.git.show([`${revision}:${filePath}`]);
  }

  /**
   * Check if a file exists at a specific revision
   */
  async fileExistsAtRevision(filePath: string, revision: string = 'HEAD'): Promise<boolean> {
    try {
      await this.git.show([`${revision}:${filePath}`]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the underlying simple-git instance for advanced operations
   */
  getRawGit(): SimpleGit {
    return this.git;
  }
}

// ============================================================================
// Factory Function
// ============================================================================

export function createGitManager(basePath: string, options?: Partial<GitConfig>): GitManager {
  return new GitManager({ basePath, ...options });
}

// ============================================================================
// Index Export
// ============================================================================

export { simpleGit };
