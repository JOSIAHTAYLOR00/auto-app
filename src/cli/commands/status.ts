/**
 * ASEF Status Command
 * Display current experiment status and history
 */

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../../core/config.js';
import { createGitManager } from '../../integrations/git.js';
import { getLogger } from '../../core/logger.js';

export const statusCommand = new Command('status')
  .description('Show experiment status and history')
  .option('-a, --all', 'Show all experiments (including old)')
  .option('--json', 'Output as JSON')
  .action(async (options) => {
    const logger = getLogger();
    const cwd = process.cwd();

    if (!options.json) {
      console.log(chalk.bold('\n📊 ASEF Status\n'));
    }

    // Check if ASEF is initialized
    // Check for any supported config file
    const configFiles = ['asef.config.ts', 'asef.config.js', 'asef.config.mjs', 'asef.config.json'];
    const configPath = configFiles.map(f => resolve(cwd, f)).find(p => existsSync(p));
    const asefDir = resolve(cwd, '.asef');

    if (!existsSync(configPath)) {
      if (options.json) {
        console.log(JSON.stringify({ initialized: false, error: 'Not initialized' }));
      } else {
        console.log(chalk.yellow('ASEF is not initialized in this project.'));
        console.log(chalk.gray('\nRun `asef init` to get started.'));
      }
      return;
    }

    // Load config
    let config;
    try {
      config = await loadConfig({ cwd });
    } catch (error) {
      if (options.json) {
        console.log(JSON.stringify({ initialized: true, error: 'Config error' }));
      } else {
        console.log(chalk.red('Failed to load configuration.'));
      }
      return;
    }

    // Git status
    const git = createGitManager(cwd, { branchPrefix: config.isolation.branchPrefix });
    const currentBranch = await git.getCurrentBranch();
    const isClean = await git.isClean();
    const experimentBranches = await git.listExperimentBranches();

    // Prepare status data
    const status = {
      initialized: true,
      config: {
        provider: config.llm.provider,
        model: config.llm.model,
        isolation: config.isolation.strategy,
      },
      git: {
        currentBranch,
        isClean,
        experimentBranches: experimentBranches.length,
      },
      experiments: {
        active: experimentBranches.filter((b) => !b.includes('/completed/')).length,
        total: experimentBranches.length,
        branches: experimentBranches,
      },
    };

    if (options.json) {
      console.log(JSON.stringify(status, null, 2));
      return;
    }

    // Display status
    console.log(chalk.bold('Configuration'));
    console.log(chalk.gray('─'.repeat(40)));
    console.log(`  Provider:   ${chalk.cyan(config.llm.provider)}`);
    console.log(`  Model:      ${chalk.cyan(config.llm.model)}`);
    console.log(`  Isolation:  ${chalk.cyan(config.isolation.strategy)}`);
    console.log('');

    console.log(chalk.bold('Repository'));
    console.log(chalk.gray('─'.repeat(40)));
    console.log(`  Branch:     ${chalk.cyan(currentBranch)}`);
    console.log(`  Status:     ${isClean ? chalk.green('Clean') : chalk.yellow('Has changes')}`);
    console.log('');

    console.log(chalk.bold('Experiments'));
    console.log(chalk.gray('─'.repeat(40)));

    if (experimentBranches.length === 0) {
      console.log(chalk.gray('  No experiment branches found.'));
      console.log(chalk.gray('  Run `asef run "your goal"` to start an experiment.'));
    } else {
      console.log(`  Active:     ${chalk.cyan(status.experiments.active)}`);
      console.log(`  Total:      ${chalk.cyan(status.experiments.total)}`);
      console.log('');

      if (options.all || experimentBranches.length <= 5) {
        console.log(chalk.bold('  Branches:'));
        for (const branch of experimentBranches) {
          const isCurrent = branch === currentBranch;
          const prefix = isCurrent ? chalk.green('→ ') : '  ';
          console.log(`  ${prefix}${chalk.cyan(branch)}`);
        }
      } else {
        console.log(chalk.bold('  Recent branches:'));
        for (const branch of experimentBranches.slice(0, 5)) {
          console.log(`    ${chalk.cyan(branch)}`);
        }
        console.log(chalk.gray(`    ... and ${experimentBranches.length - 5} more`));
        console.log(chalk.gray('    Use --all to see all branches'));
      }
    }

    console.log('');

    // Memory database status
    const memoryDbPath = resolve(cwd, config.memory.path);
    if (existsSync(memoryDbPath)) {
      console.log(chalk.bold('Memory'));
      console.log(chalk.gray('─'.repeat(40)));
      console.log(`  Database:   ${chalk.green('Available')}`);
      console.log(`  Path:       ${chalk.gray(config.memory.path)}`);
      console.log('');
    }

    // API key status
    console.log(chalk.bold('API Status'));
    console.log(chalk.gray('─'.repeat(40)));
    const envVars: Record<string, string> = {
      openrouter: 'OPENROUTER_API_KEY',
      anthropic: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      ollama: 'OLLAMA_HOST',
    };
    const envVar = envVars[config.llm.provider] ?? 'API_KEY';
    const hasKey = config.llm.provider === 'ollama' || !!process.env[envVar] || !!config.llm.apiKey;

    if (hasKey) {
      console.log(`  ${chalk.green('✓')} ${envVar} is set`);
    } else {
      console.log(`  ${chalk.red('✗')} ${envVar} not found`);
      console.log(chalk.gray(`    Set it with: export ${envVar}=your-key`));
    }

    console.log('');
  });
