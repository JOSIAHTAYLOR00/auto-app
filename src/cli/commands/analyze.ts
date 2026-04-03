/**
 * ASEF Analyze Command
 * Run codebase analysis to build understanding of project structure
 */

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  analyzeCodebase,
  hasCodebaseMemory,
  loadCodebaseMemory,
  saveCodebaseMemory,
  formatForPrompt,
} from '../../layers/analysis/index.js';
import { loadConfig, resolveApiKey } from '../../core/config.js';
import { createLLMClient } from '../../llm/client.js';
import { ConfigError } from '../../core/errors.js';

export const analyzeCommand = new Command('analyze')
  .description('Analyze codebase to understand project structure and conventions')
  .option('-f, --force', 'Force re-analysis even if CODEBASE.md exists')
  .option('--show', 'Display current analysis without updating')
  .option('--json', 'Output analysis as JSON')
  .option('--prompt', 'Output analysis formatted for LLM prompts')
  .option('--no-llm', 'Skip LLM deep analysis (only do programmatic detection)')
  .action(async (options) => {
    const cwd = process.cwd();

    console.log(chalk.gray(`\nAnalyzing: ${cwd}\n`));

    // Show existing analysis
    if (options.show) {
      if (!hasCodebaseMemory(cwd)) {
        console.log(chalk.yellow('\nNo CODEBASE.md found.'));
        console.log(chalk.gray(`Run 'asef analyze' to generate one.`));
        process.exit(1);
      }

      const analysis = loadCodebaseMemory(cwd);
      if (!analysis) {
        console.log(chalk.red('\nFailed to load CODEBASE.md'));
        process.exit(1);
      }

      if (options.json) {
        console.log(JSON.stringify(analysis, null, 2));
      } else if (options.prompt) {
        console.log(formatForPrompt(analysis));
      } else {
        displayAnalysisSummary(analysis);
      }
      return;
    }

    // Check if analysis already exists
    if (hasCodebaseMemory(cwd) && !options.force) {
      console.log(chalk.yellow('\nCODEBASE.md already exists.'));
      console.log(chalk.gray(`Use --force to re-analyze, or --show to view current analysis.`));
      return;
    }

    // Try to load config for LLM access
    let llmClient = undefined;
    if (options.llm !== false) {
      const configSpinner = ora('Loading configuration...').start();
      try {
        const config = await loadConfig({ cwd });
        const apiKey = resolveApiKey(config);

        if (apiKey || config.llm.provider === 'ollama') {
          configSpinner.text = 'Connecting to LLM...';
          llmClient = createLLMClient({
            ...config.llm,
            apiKey,
          });
          configSpinner.succeed(`Connected to ${config.llm.provider} (${config.llm.model})`);
        } else {
          configSpinner.warn('No API key found - skipping LLM deep analysis');
          console.log(chalk.gray('  Set your API key or run with --no-llm for programmatic analysis only\n'));
        }
      } catch (error) {
        if (error instanceof ConfigError) {
          configSpinner.warn('No ASEF config found - skipping LLM deep analysis');
          console.log(chalk.gray('  Run "asef init" to configure, or use --no-llm for programmatic analysis only\n'));
        } else {
          configSpinner.warn('Config error - skipping LLM deep analysis');
        }
      }
    }

    // Run analysis
    const spinner = ora(llmClient ? 'Analyzing codebase (with LLM deep analysis)...' : 'Analyzing codebase...').start();

    try {
      const analysis = await analyzeCodebase(cwd, { llm: llmClient });

      spinner.succeed(llmClient ? 'Codebase analysis complete (with LLM insights)' : 'Codebase analysis complete');

      // Save to CODEBASE.md
      saveCodebaseMemory(cwd, analysis);

      // Output results
      if (options.json) {
        console.log(JSON.stringify(analysis, null, 2));
      } else if (options.prompt) {
        console.log(formatForPrompt(analysis));
      } else {
        displayAnalysisSummary(analysis);
        console.log(chalk.green(`\nSaved to .asef/CODEBASE.md`));
      }
    } catch (error) {
      spinner.fail('Analysis failed');
      console.error(chalk.red(`\n${error instanceof Error ? error.message : error}`));
      process.exit(1);
    }
  });

/**
 * Display a summary of the analysis
 */
function displayAnalysisSummary(analysis: ReturnType<typeof loadCodebaseMemory>): void {
  if (!analysis) return;

  console.log('');
  console.log(chalk.bold('Codebase Analysis'));
  console.log(chalk.gray('─'.repeat(50)));

  // LLM Summary (most important)
  if (analysis.llmAnalysis) {
    console.log('');
    console.log(chalk.cyan.bold('Summary'));
    console.log(chalk.white(`  ${analysis.llmAnalysis.summary}`));

    if (analysis.llmAnalysis.importantNotes && analysis.llmAnalysis.importantNotes.length > 0) {
      console.log('');
      console.log(chalk.cyan.bold('Key Notes'));
      for (const note of analysis.llmAnalysis.importantNotes.slice(0, 3)) {
        console.log(`  ${chalk.yellow('•')} ${chalk.gray(note)}`);
      }
    }
  }

  // Framework & Stack
  console.log('');
  console.log(chalk.cyan.bold('Framework & Stack'));
  console.log(`  Framework:       ${chalk.white(analysis.framework.name)}${analysis.framework.version ? chalk.gray(` v${analysis.framework.version}`) : ''}`);
  console.log(`  Type:            ${chalk.white(analysis.framework.type)}`);
  console.log(`  Language:        ${chalk.white(analysis.language.primary)}${analysis.language.strictMode ? chalk.gray(' (strict)') : ''}`);
  if (analysis.framework.buildTool) {
    console.log(`  Build Tool:      ${chalk.white(analysis.framework.buildTool)}`);
  }
  console.log(`  Package Manager: ${chalk.white(analysis.framework.packageManager)}`);

  // Project Structure
  if (analysis.structure.rootDirs.length > 0) {
    console.log('');
    console.log(chalk.cyan.bold('Project Structure'));
    if (analysis.structure.description) {
      console.log(`  ${chalk.gray(analysis.structure.description)}`);
    }
    for (const dir of analysis.structure.rootDirs.slice(0, 8)) {
      console.log(`  ${chalk.yellow(dir.path + '/')}  ${chalk.gray(dir.purpose)}`);
    }
    if (analysis.structure.rootDirs.length > 8) {
      console.log(chalk.gray(`  ... and ${analysis.structure.rootDirs.length - 8} more directories`));
    }
  }

  // Routing
  if (analysis.routing.type !== 'unknown' && analysis.routing.type !== 'none') {
    console.log('');
    console.log(chalk.cyan.bold('Routing'));
    console.log(`  Type:            ${chalk.white(analysis.routing.type)}`);
    if (analysis.routing.routesDir) {
      console.log(`  Routes Dir:      ${chalk.white(analysis.routing.routesDir)}`);
    }
    if (analysis.routing.conventions.length > 0) {
      console.log(`  Conventions:     ${chalk.gray(analysis.routing.conventions.length + ' patterns detected')}`);
    }
  }

  // Imports
  if (analysis.imports.aliases.length > 0) {
    console.log('');
    console.log(chalk.cyan.bold('Import Conventions'));
    console.log(`  Style:           ${chalk.white(analysis.imports.preferredStyle)}`);
    console.log(`  Module System:   ${chalk.white(analysis.imports.moduleSystem)}`);
    console.log(`  Aliases:`);
    for (const alias of analysis.imports.aliases) {
      console.log(`    ${chalk.yellow(alias.alias)} → ${chalk.gray(alias.path)}`);
    }
  }

  // Components
  console.log('');
  console.log(chalk.cyan.bold('Component Patterns'));
  console.log(`  Style:           ${chalk.white(analysis.components.style)}`);
  console.log(`  Export:          ${chalk.white(analysis.components.exportStyle)}`);
  console.log(`  Naming:          ${chalk.white(analysis.components.namingConvention)}`);
  if (analysis.components.stateManagement) {
    console.log(`  State:           ${chalk.white(analysis.components.stateManagement)}`);
  }

  // Database
  if (analysis.database.orm) {
    console.log('');
    console.log(chalk.cyan.bold('Database'));
    console.log(`  ORM:             ${chalk.white(analysis.database.orm)}`);
    if (analysis.database.schemaLocation) {
      console.log(`  Schema:          ${chalk.white(analysis.database.schemaLocation)}`);
    }
    if (analysis.database.clientLocation) {
      console.log(`  Client:          ${chalk.white(analysis.database.clientLocation)}`);
    }
  }

  // Styling
  if (analysis.styling.approach !== 'none') {
    console.log('');
    console.log(chalk.cyan.bold('Styling'));
    console.log(`  Approach:        ${chalk.white(analysis.styling.approach)}`);
    if (analysis.styling.configFile) {
      console.log(`  Config:          ${chalk.white(analysis.styling.configFile)}`);
    }
  }

  // Testing
  if (analysis.testing.framework) {
    console.log('');
    console.log(chalk.cyan.bold('Testing'));
    console.log(`  Framework:       ${chalk.white(analysis.testing.framework)}`);
    if (analysis.testing.e2eFramework) {
      console.log(`  E2E:             ${chalk.white(analysis.testing.e2eFramework)}`);
    }
    if (analysis.testing.testDir) {
      console.log(`  Test Dir:        ${chalk.white(analysis.testing.testDir)}`);
    }
  }

  // Key Files
  if (analysis.keyFiles.length > 0) {
    console.log('');
    console.log(chalk.cyan.bold('Key Files'));
    const criticalFiles = analysis.keyFiles.filter((f) => f.importance === 'critical');
    const importantFiles = analysis.keyFiles.filter((f) => f.importance === 'important');

    for (const file of criticalFiles) {
      console.log(`  ${chalk.red('●')} ${chalk.white(file.path)}  ${chalk.gray(file.purpose)}`);
    }
    for (const file of importantFiles.slice(0, 5)) {
      console.log(`  ${chalk.yellow('●')} ${chalk.white(file.path)}  ${chalk.gray(file.purpose)}`);
    }
  }

  // Successful Patterns
  if (analysis.successfulPatterns.length > 0) {
    console.log('');
    console.log(chalk.cyan.bold('Successful Patterns'));
    for (const pattern of analysis.successfulPatterns.slice(-3)) {
      console.log(`  ${chalk.green('✓')} ${pattern.goal}`);
      console.log(`    ${chalk.gray(pattern.approach)}`);
    }
  }

  console.log('');
}
