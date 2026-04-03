/**
 * Interactive Criteria Selection
 * Terminal UI for selecting acceptance criteria
 */

import * as readline from 'node:readline';
import chalk from 'chalk';
import type { ProposedCriterion, ScoringMode, CriteriaSelection } from '../layers/criteria/types.js';

/**
 * Ask user to select scoring mode
 */
export async function promptScoringMode(): Promise<ScoringMode> {
  console.log(chalk.bold('\n🎯 Defining Success Criteria\n'));
  console.log('How should this task be scored?\n');
  console.log('  ' + chalk.cyan('[1]') + ' Subjective ' + chalk.gray('(LLM proposes criteria, you review)'));
  console.log('  ' + chalk.cyan('[2]') + ' Objective  ' + chalk.gray('(you specify exact metrics)'));
  console.log('  ' + chalk.cyan('[3]') + ' Hybrid     ' + chalk.gray('(both)'));
  console.log('');

  const answer = await prompt('Select mode (1-3): ');

  switch (answer.trim()) {
    case '1':
      return 'subjective';
    case '2':
      return 'objective';
    case '3':
      return 'hybrid';
    default:
      console.log(chalk.yellow('Invalid selection, defaulting to subjective'));
      return 'subjective';
  }
}

/**
 * Display proposed criteria and let user select
 */
export async function promptCriteriaSelection(
  proposals: ProposedCriterion[]
): Promise<CriteriaSelection> {
  console.log(chalk.bold('\n📋 Proposed Acceptance Criteria:\n'));

  // Group by priority
  const required = proposals.filter((p) => p.priority === 'required');
  const bonus = proposals.filter((p) => p.priority === 'bonus');

  if (required.length > 0) {
    console.log(chalk.green('  Required (must pass):'));
    required.forEach((p, i) => {
      const globalIndex = proposals.indexOf(p) + 1;
      console.log(chalk.green(`  ✓ [${globalIndex}] `) + p.description);
      if (p.rationale) {
        console.log(chalk.gray(`       ${p.rationale}`));
      }
    });
    console.log('');
  }

  if (bonus.length > 0) {
    console.log(chalk.blue('  Quality (bonus points):'));
    bonus.forEach((p, i) => {
      const globalIndex = proposals.indexOf(p) + 1;
      console.log(chalk.blue(`  ✓ [${globalIndex}] `) + p.description);
      if (p.rationale) {
        console.log(chalk.gray(`       ${p.rationale}`));
      }
    });
    console.log('');
  }

  console.log(chalk.gray('─'.repeat(60)));
  console.log('');
  console.log('Enter numbers to ' + chalk.red('remove') + ' (comma-separated), or press Enter to accept all:');

  const answer = await prompt('> ');

  if (!answer.trim()) {
    // Accept all
    return {
      accepted: proposals.map((_, i) => i),
      rejected: [],
      custom: [],
    };
  }

  // Parse rejected indices
  const rejected = answer
    .split(',')
    .map((s) => parseInt(s.trim(), 10) - 1) // Convert to 0-indexed
    .filter((n) => !isNaN(n) && n >= 0 && n < proposals.length);

  const accepted = proposals
    .map((_, i) => i)
    .filter((i) => !rejected.includes(i));

  // Show what was selected
  console.log('');
  console.log(chalk.green(`✓ Accepted ${accepted.length} criteria`));
  if (rejected.length > 0) {
    console.log(chalk.yellow(`✗ Removed ${rejected.length} criteria`));
  }

  return {
    accepted,
    rejected,
    custom: [],
  };
}

/**
 * Prompt user for objective metrics
 */
export async function promptObjectiveMetrics(): Promise<string[]> {
  console.log(chalk.bold('\n📊 Define Objective Metrics\n'));
  console.log('Enter the metrics to test (one per line, empty line to finish):');
  console.log(chalk.gray('Examples:'));
  console.log(chalk.gray('  - Page loads in under 2 seconds'));
  console.log(chalk.gray('  - Test coverage above 80%'));
  console.log(chalk.gray('  - Bundle size under 500KB'));
  console.log('');

  const metrics: string[] = [];

  while (true) {
    const answer = await prompt(`[${metrics.length + 1}] `);

    if (!answer.trim()) {
      if (metrics.length === 0) {
        console.log(chalk.yellow('At least one metric is required'));
        continue;
      }
      break;
    }

    metrics.push(answer.trim());
  }

  return metrics;
}

/**
 * Ask user if they want to add custom criteria
 */
export async function promptCustomCriteria(): Promise<string[]> {
  console.log('');
  const addCustom = await prompt('Add custom criteria? (y/N) ');

  if (addCustom.toLowerCase() !== 'y') {
    return [];
  }

  console.log(chalk.gray('Enter custom criteria (one per line, empty line to finish):'));

  const custom: string[] = [];

  while (true) {
    const answer = await prompt(`[custom ${custom.length + 1}] `);

    if (!answer.trim()) {
      break;
    }

    custom.push(answer.trim());
  }

  return custom;
}

/**
 * Confirm before proceeding
 */
export async function promptConfirm(message: string): Promise<boolean> {
  const answer = await prompt(`${message} (Y/n) `);
  return answer.toLowerCase() !== 'n';
}

/**
 * Show generated tests summary and confirm
 */
export async function promptTestConfirmation(
  testCount: number,
  passOnBaseline: number
): Promise<boolean> {
  console.log('');
  console.log(chalk.bold('⚙️  Test Generation Summary:\n'));
  console.log(`  Created: ${chalk.cyan(testCount)} test cases`);
  console.log(`  Pass on baseline: ${passOnBaseline === 0 ? chalk.green('0') : chalk.yellow(passOnBaseline)} ` +
    chalk.gray('(should be 0 for new functionality)'));
  console.log('');

  if (passOnBaseline > 0) {
    console.log(chalk.yellow('⚠ Some tests pass on baseline - they may not test new functionality'));
  }

  return promptConfirm('Proceed with experiments?');
}

/**
 * Simple readline prompt
 */
function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}
