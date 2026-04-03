/**
 * ASEF CLI Entry Point
 * Autonomous Software Evolution Framework
 */

// Load .env file from current working directory (must be first!)
import { config as loadDotenv } from 'dotenv';
loadDotenv();

import { Command } from 'commander';
import chalk from 'chalk';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initCommand } from './commands/init.js';
import { runCommand } from './commands/run.js';
import { statusCommand } from './commands/status.js';
import { configCommand } from './commands/config.js';
import { analyzeCommand } from './commands/analyze.js';
import { configureLogger } from '../core/logger.js';

// Get package.json for version
const __dirname = dirname(fileURLToPath(import.meta.url));
let version = '0.1.0';
try {
  const pkgPath = resolve(__dirname, '../../package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
  version = pkg.version;
} catch {
  // Use default version
}

// ASCII Art Banner
const banner = `
${chalk.cyan('╔═══════════════════════════════════════════════════════════╗')}
${chalk.cyan('║')}  ${chalk.bold.white('ASEF')} - Autonomous Software Evolution Framework        ${chalk.cyan('║')}
${chalk.cyan('║')}  ${chalk.gray('Build, evaluate, and recursively improve software')}      ${chalk.cyan('║')}
${chalk.cyan('╚═══════════════════════════════════════════════════════════╝')}
`;

const program = new Command();

program
  .name('asef')
  .description('Autonomous Software Evolution Framework')
  .version(version, '-v, --version', 'Output the current version')
  .option('-d, --debug', 'Enable debug logging')
  .option('-q, --quiet', 'Suppress non-essential output')
  .option('-c, --config <path>', 'Path to config file')
  .hook('preAction', (thisCommand) => {
    const opts = thisCommand.opts();

    // Configure logger based on flags
    configureLogger({
      level: opts.debug ? 'debug' : opts.quiet ? 'warn' : 'info',
      pretty: true,
    });
  });

// Add commands
program.addCommand(initCommand);
program.addCommand(runCommand);
program.addCommand(statusCommand);
program.addCommand(configCommand);
program.addCommand(analyzeCommand);

// Custom help
program.addHelpText('beforeAll', banner);

program.addHelpText('after', `
${chalk.bold('Examples:')}
  ${chalk.gray('# Initialize ASEF in current project')}
  $ asef init

  ${chalk.gray('# Analyze codebase structure and conventions')}
  $ asef analyze

  ${chalk.gray('# Run an improvement experiment')}
  $ asef run "improve test coverage for auth module"

  ${chalk.gray('# Run with web dashboard')}
  $ asef run --ui "add error handling"

  ${chalk.gray('# Check experiment status')}
  $ asef status

  ${chalk.gray('# Reset config to defaults')}
  $ asef config reset

  ${chalk.gray('# Run with specific config')}
  $ asef -c ./my-config.ts run "optimize database queries"

${chalk.bold('Documentation:')}
  ${chalk.blue('https://github.com/asef/asef#readme')}
`);

// Error handling
program.exitOverride((err) => {
  if (err.code === 'commander.help') {
    process.exit(0);
  }
  if (err.code === 'commander.version') {
    process.exit(0);
  }
  console.error(chalk.red(`Error: ${err.message}`));
  process.exit(1);
});

// Parse arguments
program.parseAsync(process.argv).catch((err) => {
  console.error(chalk.red(`Error: ${err.message}`));
  if (process.env['DEBUG']) {
    console.error(err.stack);
  }
  process.exit(1);
});
