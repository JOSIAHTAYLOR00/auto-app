/**
 * ASEF Init Command
 * Initialize ASEF in a project
 */

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createGitManager } from '../../integrations/git.js';
import { getLogger } from '../../core/logger.js';
import { analyzeCodebase, saveCodebaseMemory, createDefaultMetrics } from '../../layers/analysis/index.js';
import { createLLMClient } from '../../llm/client.js';

const DEFAULT_CONFIG_TEMPLATE = `// ASEF Configuration
// See https://github.com/asef/asef#configuration for options

/** @type {import('asef').ASEFConfig} */
export default {
  // ============================================================================
  // Project Configuration
  // ============================================================================
  project: {
    // Project root directory (relative to config file)
    root: '.',

    // Base branch for experiments
    branch: 'main',

    // Build command (runs before tests)
    buildCommand: 'npm run build',

    // Test command (used for evaluation)
    testCommand: 'npm test',

    // Development server command (optional)
    // devCommand: 'npm run dev',

    // Production start command (optional)
    // startCommand: 'npm start',
  },

  // ============================================================================
  // LLM Configuration
  // ============================================================================
  // Supported providers: 'openrouter' | 'anthropic' | 'openai' | 'ollama'
  llm: {
    // LLM provider to use
    provider: 'openrouter',

    // Model identifier (provider-specific)
    model: 'anthropic/claude-sonnet-4',

    // API key (or set via environment variable: OPENROUTER_API_KEY, ANTHROPIC_API_KEY, etc.)
    // apiKey: process.env.OPENROUTER_API_KEY,

    // Custom API base URL (for proxies or self-hosted)
    // baseUrl: 'https://api.openrouter.ai/api/v1',

    // Maximum tokens per response
    // maxTokens: 16000,

    // Temperature for generation (0-2, lower = more deterministic)
    // temperature: 0.7,

    // Maximum budget in dollars (experiments stop when exceeded)
    // budget: 10.00,

    // Cost per 1M input tokens (for budget tracking)
    // inputTokenCost: 3.00,

    // Cost per 1M output tokens (for budget tracking)
    // outputTokenCost: 15.00,
  },

  // ============================================================================
  // Isolation Strategy
  // ============================================================================
  // How experiments are isolated from the main codebase
  isolation: {
    // Strategy: 'git-branch' | 'clone' | 'docker'
    strategy: 'git-branch',

    // Prefix for experiment branches
    branchPrefix: 'asef/exp/',

    // Delete experiment branch after successful merge
    cleanupOnSuccess: true,

    // Delete experiment branch after failure
    cleanupOnFailure: false,

    // Working directory for 'clone' strategy
    // workDir: '/tmp/asef-experiments',

    // Docker image for 'docker' strategy
    // dockerImage: 'node:20-alpine',
  },

  // ============================================================================
  // Evaluation Configuration
  // ============================================================================
  evaluation: {
    // Metrics to evaluate experiments
    // Types: 'tests' | 'coverage' | 'performance' | 'bundle-size' | 'llm-judge' | 'custom'
    metrics: [
      { type: 'tests', weight: 1.0 },
      // { type: 'coverage', weight: 0.2 },
      // { type: 'performance', weight: 0.2 },
      // { type: 'bundle-size', weight: 0.1 },
      // { type: 'llm-judge', weight: 0.2, criteria: ['code-quality', 'maintainability'] },
      // { type: 'custom', weight: 0.1, name: 'my-metric', command: 'npm run custom-check' },
    ],

    // Branch to compare against for baseline metrics
    baseline: 'main',

    // Minimum score (0-1) for an experiment to be considered successful
    minScore: 0.7,

    // Timeout for evaluation commands (ms)
    // timeout: 300000, // 5 minutes
  },

  // ============================================================================
  // Experimentation Settings
  // ============================================================================
  experimentation: {
    // Search strategy: 'evolutionary' | 'hill-climb' | 'random'
    strategy: 'evolutionary',

    // Number of experiments per generation
    populationSize: 3,

    // Maximum generations to run
    generations: 5,

    // Maximum total attempts (overrides generations if set)
    // maxAttempts: 20,

    // Mutation rate for evolutionary strategy (0-1)
    // mutationRate: 0.3,

    // Ratio of top experiments to keep for next generation (0-1)
    // eliteRatio: 0.2,

    // Number of experiments to run in parallel (future feature)
    // parallelExperiments: 1,
  },

  // ============================================================================
  // Memory & Persistence
  // ============================================================================
  memory: {
    // Storage adapter: 'sqlite' | 'postgres' | 'memory'
    adapter: 'sqlite',

    // Path for SQLite database
    path: './.asef/memory.db',

    // Connection string for PostgreSQL
    // connectionString: 'postgresql://user:pass@localhost:5432/asef',
  },

  // ============================================================================
  // Safety Guardrails
  // ============================================================================
  safety: {
    // Maximum number of files that can be changed in one experiment
    maxFileChanges: 20,

    // Glob patterns for files that should never be modified
    forbiddenPaths: ['*.env*', 'secrets/*', '*.pem', '*.key'],

    // Require tests to pass for success
    requireTests: true,

    // Glob patterns requiring human approval before changes are applied
    // humanApprovalFor: ['src/auth/*', 'src/payments/*'],

    // Maximum time for a single experiment (ms)
    // maxExperimentTime: 600000, // 10 minutes

    // Maximum concurrent child processes
    // maxProcesses: 10,

    // Kill child processes when ASEF exits
    // cleanupOnExit: true,
  },
};
`;

const GITIGNORE_ADDITIONS = `
# ASEF
.asef/
`;

export const initCommand = new Command('init')
  .description('Initialize ASEF in the current project')
  .option('-f, --force', 'Overwrite existing configuration')
  .option('--no-git', 'Skip git repository check')
  .option('-p, --provider <provider>', 'LLM provider to use', 'openrouter')
  .option('-m, --model <model>', 'Default model to use')
  .action(async (options) => {
    const logger = getLogger();
    const cwd = process.cwd();

    console.log(chalk.bold('\nInitializing ASEF...\n'));

    // Check for existing config
    const configPath = resolve(cwd, 'asef.config.mjs');
    if (existsSync(configPath) && !options.force) {
      console.log(chalk.yellow('ASEF is already initialized in this project.'));
      console.log(chalk.gray(`Config file: ${relative(cwd, configPath)}`));
      console.log(chalk.gray('\nUse --force to overwrite the existing configuration.'));
      return;
    }

    const spinner = ora('Checking project...').start();

    // Check if it's a git repository
    if (options.git !== false) {
      try {
        const git = createGitManager(cwd);
        const isRepo = await git.isRepo();
        if (!isRepo) {
          spinner.fail('Not a git repository');
          console.log(chalk.yellow('\nASEF requires a git repository for experiment isolation.'));
          console.log(chalk.gray('Run `git init` first, or use --no-git to skip this check.'));
          process.exit(1);
        }
        spinner.succeed('Git repository found');
      } catch (error) {
        spinner.fail('Git check failed');
        logger.error('Git check failed', error);
        process.exit(1);
      }
    } else {
      spinner.info('Skipping git check');
    }

    // Create .asef directory
    spinner.start('Creating ASEF directory...');
    const asefDir = resolve(cwd, '.asef');
    if (!existsSync(asefDir)) {
      mkdirSync(asefDir, { recursive: true });
    }
    spinner.succeed('Created .asef directory');

    // Generate config with user options
    spinner.start('Generating configuration...');
    let config = DEFAULT_CONFIG_TEMPLATE;

    if (options.provider && options.provider !== 'openrouter') {
      config = config.replace(
        "provider: 'openrouter'",
        `provider: '${options.provider}'`
      );
    }

    if (options.model) {
      config = config.replace(
        "model: 'anthropic/claude-sonnet-4'",
        `model: '${options.model}'`
      );
    }

    writeFileSync(configPath, config);
    spinner.succeed('Generated asef.config.mjs');

    // Update .gitignore
    spinner.start('Updating .gitignore...');
    const gitignorePath = resolve(cwd, '.gitignore');
    if (existsSync(gitignorePath)) {
      const existing = await import('node:fs').then((fs) =>
        fs.readFileSync(gitignorePath, 'utf-8')
      );
      if (!existing.includes('.asef/')) {
        writeFileSync(gitignorePath, existing + GITIGNORE_ADDITIONS);
        spinner.succeed('Updated .gitignore');
      } else {
        spinner.info('.gitignore already contains ASEF entries');
      }
    } else {
      writeFileSync(gitignorePath, GITIGNORE_ADDITIONS.trim() + '\n');
      spinner.succeed('Created .gitignore');
    }

    // Run codebase analysis
    // Try to get API key from environment for LLM-powered deep analysis
    const provider = options.provider || 'openrouter';
    const apiKey = getApiKeyFromEnv(provider);
    let llmClient = undefined;

    if (apiKey || provider === 'ollama') {
      spinner.start('Connecting to LLM for deep analysis...');
      try {
        const model = options.model || getDefaultModel(provider);
        llmClient = createLLMClient({
          provider: provider as 'openrouter' | 'anthropic' | 'openai' | 'ollama',
          model,
          apiKey,
        });
        spinner.succeed(`Connected to ${provider} (${model})`);
      } catch (error) {
        spinner.warn('Could not connect to LLM - using programmatic analysis only');
        logger.debug('LLM connection error:', error);
      }
    } else {
      spinner.info('No API key found - using programmatic analysis only');
      console.log(chalk.gray(`  Set ${getEnvVarName(provider)} for LLM-powered deep analysis\n`));
    }

    spinner.start(llmClient ? 'Analyzing codebase (with LLM deep analysis)...' : 'Analyzing codebase...');
    try {
      const analysis = await analyzeCodebase(cwd, { llm: llmClient });
      saveCodebaseMemory(cwd, analysis);
      spinner.succeed(
        llmClient
          ? `Analyzed codebase with LLM: ${analysis.framework.name} (${analysis.framework.type})`
          : `Analyzed codebase: ${analysis.framework.name} (${analysis.framework.type})`
      );
    } catch (error) {
      spinner.warn('Codebase analysis failed - you can run "asef analyze" later');
      logger.debug('Analysis error:', error);
    }

    // Create default METRICS.md
    spinner.start('Creating default success metrics...');
    try {
      createDefaultMetrics(cwd);
      spinner.succeed('Created .asef/METRICS.md (edit to customize success criteria)');
    } catch (error) {
      spinner.warn('Failed to create METRICS.md');
      logger.debug('Metrics creation error:', error);
    }

    // Success message
    console.log(chalk.green('\n✓ ASEF initialized successfully!\n'));

    console.log(chalk.bold('Next steps:'));
    console.log(chalk.gray('  1. Edit asef.config.mjs to customize your settings'));
    console.log(chalk.gray('  2. Set your API key:'));
    console.log(chalk.cyan(`     export ${getEnvVarName(options.provider)}=your-api-key`));
    console.log(chalk.gray('  3. Run your first experiment:'));
    console.log(chalk.cyan('     asef run "your improvement goal"'));
    console.log('');
  });

function getEnvVarName(provider: string): string {
  const vars: Record<string, string> = {
    openrouter: 'OPENROUTER_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    ollama: 'OLLAMA_HOST',
  };
  return vars[provider] ?? 'OPENROUTER_API_KEY';
}

function getApiKeyFromEnv(provider: string): string | undefined {
  const envVars: Record<string, string[]> = {
    openrouter: ['OPENROUTER_API_KEY'],
    anthropic: ['ANTHROPIC_API_KEY'],
    openai: ['OPENAI_API_KEY'],
    ollama: ['OLLAMA_HOST'],
  };
  const vars = envVars[provider] ?? ['OPENROUTER_API_KEY'];
  for (const v of vars) {
    if (process.env[v]) {
      return process.env[v];
    }
  }
  return undefined;
}

function getDefaultModel(provider: string): string {
  const models: Record<string, string> = {
    openrouter: 'anthropic/claude-sonnet-4',
    anthropic: 'claude-sonnet-4-20250514',
    openai: 'gpt-4o',
    ollama: 'llama3.2',
  };
  return models[provider] ?? 'anthropic/claude-sonnet-4';
}
