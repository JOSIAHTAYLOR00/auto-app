/**
 * ASEF Config Command
 * Manage configuration files
 */

import { writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command } from 'commander';
import chalk from 'chalk';

const DEFAULT_CONFIG = `// ASEF Configuration
// All available options with their defaults shown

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

    // Build command (optional - auto-detected if not set)
    // buildCommand: 'npm run build',

    // Test command (optional - auto-detected if not set)
    // testCommand: 'npm test',

    // Dev server command (optional)
    // devCommand: 'npm run dev',

    // Start command (optional)
    // startCommand: 'npm start',
  },

  // ============================================================================
  // LLM Configuration
  // ============================================================================
  llm: {
    // Provider: 'openrouter' | 'anthropic' | 'openai' | 'ollama'
    provider: 'openrouter',

    // Model identifier (provider-specific format)
    model: 'anthropic/claude-sonnet-4',

    // API key (optional - falls back to environment variable)
    // apiKey: process.env.OPENROUTER_API_KEY,

    // Custom base URL for API (optional - for proxies or self-hosted)
    // baseUrl: 'https://api.example.com/v1',

    // Maximum tokens per response (default: 16000)
    // maxTokens: 16000,

    // Temperature for generation (0-2, default: 0.7)
    // temperature: 0.7,

    // Maximum budget in dollars - experiments stop when exceeded (optional)
    // budget: 10.00,

    // Custom token costs for budget tracking (optional)
    // If not set, uses built-in estimates for known models
    // inputTokenCost: 3.00,    // Cost per 1 million input tokens
    // outputTokenCost: 15.00,  // Cost per 1 million output tokens
  },

  // ============================================================================
  // Isolation Strategy
  // ============================================================================
  isolation: {
    // Strategy: 'git-branch' | 'clone' | 'docker'
    strategy: 'git-branch',

    // Prefix for experiment branches (git-branch strategy)
    branchPrefix: 'asef/exp/',

    // Working directory for cloned repos (clone strategy, optional)
    // workDir: '/tmp/asef-experiments',

    // Docker image to use (docker strategy, optional)
    // dockerImage: 'node:20-alpine',

    // Clean up experiment branches/clones on success (default: true)
    cleanupOnSuccess: true,

    // Clean up on failure - keep for debugging (default: false)
    cleanupOnFailure: false,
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
      // {
      //   type: 'llm-judge',
      //   weight: 0.2,
      //   criteria: ['code-quality', 'maintainability'],
      // },
      // {
      //   type: 'custom',
      //   name: 'Lighthouse Score',
      //   weight: 0.1,
      //   command: 'npm run lighthouse -- --output=json',
      // },
    ],

    // Branch to compare against for improvements
    baseline: 'main',

    // Minimum score (0-1) to consider an experiment successful (default: 0.7)
    minScore: 0.7,

    // Evaluation timeout in milliseconds (default: 300000 / 5 minutes)
    // timeout: 300000,
  },

  // ============================================================================
  // Experimentation Settings
  // ============================================================================
  experimentation: {
    // Strategy: 'evolutionary' | 'hill-climb' | 'random'
    strategy: 'evolutionary',

    // Number of parallel experiment variants per generation (default: 3)
    populationSize: 3,

    // Maximum generations/iterations to run (default: 5)
    generations: 5,

    // Maximum attempts before stopping - overrides generations if set (optional)
    // maxAttempts: 20,

    // Mutation rate for evolutionary strategy (0-1, default: 0.3)
    // mutationRate: 0.3,

    // Ratio of top experiments that survive to next generation (0-1, default: 0.2)
    // eliteRatio: 0.2,

    // Number of experiments to run in parallel (default: 1)
    // parallelExperiments: 1,
  },

  // ============================================================================
  // Memory / Persistence
  // ============================================================================
  memory: {
    // Adapter: 'sqlite' | 'postgres' | 'memory'
    adapter: 'sqlite',

    // Database path for SQLite (default: './.asef/memory.db')
    path: './.asef/memory.db',

    // Connection string for PostgreSQL (optional)
    // connectionString: 'postgresql://user:pass@localhost:5432/asef',
  },

  // ============================================================================
  // Safety Guardrails
  // ============================================================================
  safety: {
    // Maximum files that can be changed per experiment (default: 20)
    maxFileChanges: 20,

    // Glob patterns for files that should never be modified
    forbiddenPaths: ['*.env*', 'secrets/*', '*.pem', '*.key'],

    // Require tests to pass for experiment to be considered (default: true)
    requireTests: true,

    // Patterns requiring human approval before applying (default: [])
    // humanApprovalFor: ['database-schema', 'security-sensitive'],

    // Maximum time for a single experiment in milliseconds (default: 600000 / 10 min)
    // maxExperimentTime: 600000,

    // Maximum concurrent child processes to prevent system overload (default: 10)
    // maxProcesses: 10,

    // Kill child processes when ASEF exits (default: true)
    // cleanupOnExit: true,
  },
};
`;

const CONFIG_FILES = ['asef.config.js', 'asef.config.ts', 'asef.config.mjs', 'asef.config.json'];

export const configCommand = new Command('config')
  .description('Manage ASEF configuration');

configCommand
  .command('reset')
  .description('Reset configuration to default template')
  .option('-f, --force', 'Overwrite existing config without prompting')
  .option('--format <format>', 'Config format: js, ts, mjs, json', 'js')
  .action(async (options) => {
    const cwd = process.cwd();
    const filename = `asef.config.${options.format}`;
    const configPath = resolve(cwd, filename);

    // Check for existing config files
    const existingConfigs = CONFIG_FILES.filter(f => existsSync(resolve(cwd, f)));

    if (existingConfigs.length > 0 && !options.force) {
      console.log(chalk.yellow(`\nExisting config file(s) found:`));
      existingConfigs.forEach(f => console.log(chalk.gray(`  - ${f}`)));
      console.log(chalk.yellow(`\nUse --force to overwrite, or delete manually first.`));
      process.exit(1);
    }

    // Generate config content based on format
    let content: string;
    if (options.format === 'json') {
      // Convert to JSON (strip comments and export)
      content = JSON.stringify({
        project: { root: '.', branch: 'main' },
        llm: { provider: 'openrouter', model: 'anthropic/claude-sonnet-4' },
        isolation: { strategy: 'git-branch', branchPrefix: 'asef/exp/', cleanupOnSuccess: true, cleanupOnFailure: false },
        evaluation: { metrics: [{ type: 'tests', weight: 1 }], baseline: 'main', minScore: 0.7 },
        experimentation: { strategy: 'evolutionary', populationSize: 3, generations: 5 },
        memory: { adapter: 'sqlite', path: './.asef/memory.db' },
        safety: { maxFileChanges: 20, forbiddenPaths: ['*.env*', 'secrets/*', '*.pem', '*.key'], requireTests: true },
      }, null, 2);
    } else if (options.format === 'ts') {
      content = DEFAULT_CONFIG.replace(
        '/** @type {import(\'asef\').ASEFConfig} */',
        'import type { ASEFConfig } from \'asef\';\n\nconst config: ASEFConfig ='
      ).replace('export default {', '{').replace(/};$/, '} satisfies ASEFConfig;\n\nexport default config;');
    } else {
      content = DEFAULT_CONFIG;
    }

    try {
      writeFileSync(configPath, content, 'utf-8');
      console.log(chalk.green(`\n✓ Created ${filename}`));
      console.log(chalk.gray(`\nEdit this file to customize your ASEF configuration.`));
    } catch (error) {
      console.log(chalk.red(`\n✗ Failed to create config file`));
      console.log(chalk.gray(`  ${error instanceof Error ? error.message : error}`));
      process.exit(1);
    }
  });

configCommand
  .command('path')
  .description('Show the path to the current config file')
  .action(() => {
    const cwd = process.cwd();

    for (const filename of CONFIG_FILES) {
      const configPath = resolve(cwd, filename);
      if (existsSync(configPath)) {
        console.log(configPath);
        return;
      }
    }

    console.log(chalk.yellow('No config file found'));
    console.log(chalk.gray(`Run 'asef config reset' to create one.`));
    process.exit(1);
  });
