/**
 * ASEF Run Command
 * Execute an improvement experiment
 */

import { randomUUID } from 'node:crypto';
import { Command } from 'commander';
import chalk from 'chalk';
import ora, { type Ora } from 'ora';
import { loadConfig, resolveApiKey } from '../../core/config.js';
import { getLogger } from '../../core/logger.js';
import { initProcessManager } from '../../utils/process-manager.js';
import { createLLMClient } from '../../llm/client.js';
import { createGitManager } from '../../integrations/git.js';
import { ConfigError, LLMAuthenticationError } from '../../core/errors.js';
import { createOrchestrator, type ProgressEvent, type RunResult } from '../../layers/orchestration/index.js';
import { createGoalParser } from '../../layers/goal/index.js';
import {
  createCriteriaGenerator,
  createTestGenerator,
  type CriteriaConfig,
  type Criterion,
  type GeneratedTest,
} from '../../layers/criteria/index.js';
import {
  promptScoringMode,
  promptCriteriaSelection,
  promptObjectiveMetrics,
  promptCustomCriteria,
  promptTestConfirmation,
} from '../criteria-prompt.js';
import * as readline from 'node:readline';
import {
  startUIServer,
  stopUIServer,
  initUIState,
  emitProgressEvent,
  updateCost,
  completeRun,
  addLog,
  isStopRequested,
} from '../../ui/server/index.js';
import {
  hasCodebaseMemory,
  analyzeCodebase,
  saveCodebaseMemory,
  loadCodebaseMemory,
  loadUserMetrics,
} from '../../layers/analysis/index.js';
import {
  captureBaseline,
  saveBaseline,
  loadBaseline,
  type Baseline,
} from '../../layers/baseline/index.js';

export const runCommand = new Command('run')
  .description('Run an improvement experiment')
  .argument('<goal>', 'The improvement goal (e.g., "improve test coverage")')
  .option('-n, --dry-run', 'Show what would be done without making changes')
  .option('-p, --parallel <count>', 'Number of parallel experiments', '1')
  .option('-g, --generations <count>', 'Maximum generations to run')
  .option('--no-cleanup', 'Keep experiment branches after completion')
  .option('--branch <name>', 'Base branch to use')
  .option('-s, --simple', 'Skip criteria selection (use basic pass/fail scoring)')
  .option('--ui', 'Open web dashboard for real-time monitoring')
  .action(async (goal: string, options) => {
    const logger = getLogger();
    const cwd = process.cwd();

    console.log(chalk.bold('\n🧬 ASEF Experiment Runner\n'));
    console.log(chalk.gray(`Goal: ${chalk.white(goal)}\n`));

    // Load configuration
    const configSpinner = ora('Loading configuration...').start();
    let config;
    try {
      config = await loadConfig({ cwd });

      // Initialize process manager with safety limits
      initProcessManager({
        maxProcesses: config.safety.maxProcesses,
        cleanupOnExit: config.safety.cleanupOnExit,
      });

      configSpinner.succeed('Configuration loaded');
    } catch (error) {
      configSpinner.fail('Failed to load configuration');
      if (error instanceof ConfigError) {
        console.log(chalk.red(`\n${error.message}`));
        console.log(chalk.gray('\nRun `asef init` to create a configuration file.'));
      } else {
        console.log(chalk.red(`\n${error}`));
      }
      process.exit(1);
    }

    // Resolve API key (skip for dry-run)
    const apiKey = resolveApiKey(config);
    if (!apiKey && config.llm.provider !== 'ollama' && !options.dryRun) {
      console.log(chalk.red('\n✗ No API key found'));
      console.log(chalk.gray(`\nSet the appropriate environment variable:`));
      const envVars: Record<string, string> = {
        openrouter: 'OPENROUTER_API_KEY',
        anthropic: 'ANTHROPIC_API_KEY',
        openai: 'OPENAI_API_KEY',
      };
      console.log(chalk.cyan(`  export ${envVars[config.llm.provider]}=your-api-key`));
      process.exit(1);
    }

    // Check git repository
    const gitSpinner = ora('Checking git repository...').start();
    try {
      const git = createGitManager(cwd, { branchPrefix: config.isolation.branchPrefix });
      const isClean = await git.isClean();

      if (!isClean && !options.dryRun) {
        gitSpinner.fail('Working tree has uncommitted changes');
        console.log(chalk.yellow('\nPlease commit or stash your changes before running experiments.'));
        process.exit(1);
      }

      const currentBranch = await git.getCurrentBranch();
      const baseBranch = options.branch ?? config.project.branch ?? currentBranch;
      gitSpinner.succeed(`Repository clean (base: ${baseBranch})`);
    } catch (error) {
      gitSpinner.fail('Git check failed');
      logger.error('Git check failed', error);
      process.exit(1);
    }

    // Check for codebase analysis (auto-analyze if missing)
    if (!hasCodebaseMemory(cwd)) {
      const analysisSpinner = ora('Analyzing codebase...').start();
      try {
        const analysis = await analyzeCodebase(cwd);
        saveCodebaseMemory(cwd, analysis);
        analysisSpinner.succeed(`Analyzed codebase: ${analysis.framework.name}`);
      } catch (error) {
        analysisSpinner.warn('Codebase analysis failed - continuing without context');
        logger.debug('Analysis error:', error);
      }
    }

    // Generate unique run ID
    const runId = randomUUID();

    // Capture baseline state (build, tests, typecheck, lint) before experiments
    let baseline: Baseline | undefined;
    const baselineSpinner = ora('Capturing baseline state (build, tests, lint)...').start();
    try {
      baseline = await captureBaseline(cwd, runId, {
        buildCommand: config.project.buildCommand,
        testCommand: config.project.testCommand,
        timeout: config.safety.maxExperimentTime,
      });
      saveBaseline(cwd, baseline);

      const parts: string[] = [];
      if (baseline.build) {
        parts.push(`build: ${baseline.build.success ? '✓' : '✗'}`);
      }
      if (baseline.typecheck) {
        parts.push(`types: ${baseline.typecheck.success ? '✓' : `${baseline.typecheck.errorCount} errors`}`);
      }
      if (baseline.tests) {
        parts.push(`tests: ${baseline.tests.passed}/${baseline.tests.total} passing`);
      }
      if (baseline.lint) {
        parts.push(`lint: ${baseline.lint.errorCount} errors`);
      }

      baselineSpinner.succeed(`Baseline captured (${parts.join(', ')})`);
    } catch (error) {
      baselineSpinner.warn('Failed to capture baseline - regression detection will be limited');
      logger.debug('Baseline capture error:', error);
    }

    // Dry run output (skip LLM connectivity check)
    if (options.dryRun) {
      console.log(chalk.yellow('\n⚠ Dry run mode - no changes will be made\n'));
      console.log(chalk.bold('Would execute:'));
      console.log(chalk.gray(`  • Parse goal: "${goal}"`));
      console.log(chalk.gray(`  • Create ${options.parallel} experiment branch(es)`));
      console.log(chalk.gray(`  • Generate code modifications using ${config.llm.provider}/${config.llm.model}`));
      console.log(chalk.gray(`  • Run tests and evaluate`));
      console.log(chalk.gray(`  • Select best variant and merge (or create PR)`));
      console.log('');
      return;
    }

    // Start UI server if requested
    let uiUrl: string | undefined;
    if (options.ui) {
      try {
        const { url } = await startUIServer();
        uiUrl = url;
        console.log(chalk.cyan(`\n📊 Dashboard: ${chalk.bold(url)}\n`));

        // Initialize UI state
        const maxGens = options.generations ? parseInt(options.generations, 10) : config.experimentation.generations;
        initUIState({
          runId,
          goal,
          maxGenerations: maxGens,
          budget: config.llm.budget,
          maxProcesses: config.safety.maxProcesses,
          baseBranch: options.branch ?? config.project.branch ?? 'main',
        });

        // Open browser
        const open = await import('open');
        await open.default(url);
      } catch (error) {
        console.log(chalk.yellow(`\n⚠ Failed to start UI server: ${error instanceof Error ? error.message : error}`));
        console.log(chalk.gray('Continuing without dashboard...'));
      }
    }

    // Initialize LLM client
    const llmSpinner = ora('Connecting to LLM provider...').start();
    let llmClient;
    try {
      llmClient = createLLMClient({
        ...config.llm,
        apiKey,
      });

      // Quick connectivity check
      const available = await llmClient.provider.isAvailable();
      if (!available) {
        throw new Error('Provider not available');
      }

      llmSpinner.succeed(`Connected to ${config.llm.provider} (${config.llm.model})`);
    } catch (error) {
      llmSpinner.fail('Failed to connect to LLM provider');
      if (error instanceof LLMAuthenticationError) {
        console.log(chalk.red('\n✗ Authentication failed. Check your API key.'));
      } else {
        console.log(chalk.red(`\n${error instanceof Error ? error.message : error}`));
      }
      process.exit(1);
    }

    // Parse goal first (needed for criteria generation)
    const goalSpinner = ora('Parsing goal...').start();
    const goalParser = createGoalParser(llmClient);
    let parsedGoal;
    try {
      const { goal: pg } = await goalParser.parse({
        prompt: goal,
        projectRoot: cwd,
        buildCommand: config.project.buildCommand,
        testCommand: config.project.testCommand,
      });
      parsedGoal = pg;
      goalSpinner.succeed('Goal parsed');
      console.log(chalk.gray(`  Type: ${parsedGoal.type}, Scope: ${parsedGoal.scope}`));
    } catch (error) {
      goalSpinner.fail('Failed to parse goal');
      console.log(chalk.red(`\n${error instanceof Error ? error.message : error}`));
      process.exit(1);
    }

    // Criteria selection (skip if --simple flag)
    let criteriaConfig: CriteriaConfig | undefined;
    let generatedTests: GeneratedTest[] = [];

    if (!options.simple) {
      try {
        const result = await setupCriteria(llmClient, parsedGoal, cwd, config);
        criteriaConfig = result.criteriaConfig;
        generatedTests = result.generatedTests;
      } catch (error) {
        console.log(chalk.yellow('\n⚠ Criteria setup failed, falling back to simple scoring'));
        console.log(chalk.gray(`  ${error instanceof Error ? error.message : error}`));
      }
    }

    // Create orchestrator and run
    const orchestrator = createOrchestrator(llmClient, config);

    let currentSpinner: Ora | null = null;

    const handleProgress = (event: ProgressEvent) => {
      // Emit to UI if running
      if (options.ui) {
        emitProgressEvent(event);

        // Update cost periodically
        if ('tokenUsage' in event || event.type === 'evaluation_complete') {
          const usage = llmClient.getUsage();
          const cost = llmClient.getCost();
          updateCost(
            { prompt: usage.promptTokens, completion: usage.completionTokens, total: usage.totalTokens },
            cost
          );
        }

        // Check if stop was requested via UI
        if (isStopRequested()) {
          throw new Error('Stop requested via dashboard');
        }
      }

      switch (event.type) {
        case 'goal_parsed':
          // Already parsed above, just start generating
          currentSpinner?.succeed('Goal analyzed');
          currentSpinner = ora('Generating code...').start();
          break;

        case 'criteria_evaluated':
          currentSpinner?.succeed(`Criteria: ${event.passed}/${event.total} passed (${(event.score * 100).toFixed(1)}%)`);
          break;

        case 'experiment_started':
          currentSpinner?.succeed();
          currentSpinner = ora(`Running experiment (gen ${event.generation})...`).start();
          break;

        case 'code_generated':
          currentSpinner?.succeed(`Generated ${event.changes.length} file change(s)`);
          for (const change of event.changes.slice(0, 5)) {
            console.log(chalk.gray(`  ${change.type}: ${change.path}`));
          }
          if (event.changes.length > 5) {
            console.log(chalk.gray(`  ... and ${event.changes.length - 5} more`));
          }
          currentSpinner = ora('Building...').start();
          break;

        case 'build_complete':
          if (event.result.success) {
            currentSpinner?.succeed('Build passed');
          } else {
            currentSpinner?.fail('Build failed');
          }
          currentSpinner = ora('Running tests...').start();
          break;

        case 'test_complete':
          if (event.result.success) {
            currentSpinner?.succeed(`Tests passed (${event.result.passed}/${event.result.total})`);
          } else {
            currentSpinner?.warn(`Tests: ${event.result.passed}/${event.result.total} passed`);
          }
          currentSpinner = ora('Evaluating...').start();
          break;

        case 'evaluation_complete':
          const score = (event.result.score * 100).toFixed(1);
          if (event.result.passed) {
            currentSpinner?.succeed(`Score: ${score}% ✓`);
          } else {
            currentSpinner?.warn(`Score: ${score}%`);
          }
          break;

        case 'selection_complete':
          if (event.selectedId) {
            console.log(chalk.green(`\n✓ Selected winning experiment (score: ${(event.score * 100).toFixed(1)}%)`));
          } else {
            console.log(chalk.yellow('\n⚠ No experiment passed the minimum requirements'));
          }
          break;

        case 'changes_applied':
          console.log(chalk.green(`\n✓ Applied ${event.changes.length} file change(s) to working directory`));
          break;

        case 'learning_from_failure':
          console.log(chalk.cyan(`\n🧠 Learning from attempt ${event.generation - 1}:`));
          console.log(chalk.gray(`   ${event.insight}`));
          break;

        case 'generation_failed':
          currentSpinner?.warn(`Generation ${event.generation} failed, retrying... (${event.generation}/${event.maxGenerations})`);
          console.log(chalk.gray(`  Error: ${event.error.slice(0, 100)}`));
          currentSpinner = ora(`Retrying generation...`).start();
          break;

        case 'reflection_complete':
          currentSpinner?.succeed('Reflection complete');
          console.log(chalk.cyan('\n🤔 LLM Assessment:'));
          console.log(chalk.gray(`   ${event.reflection.assessment.slice(0, 200)}`));
          console.log(chalk.gray(`   Confidence: ${event.reflection.confidenceScore}/100`));
          if (event.reflection.strengths.length > 0) {
            console.log(chalk.green(`   ✓ ${event.reflection.strengths[0]}`));
          }
          if (event.reflection.weaknesses.length > 0) {
            console.log(chalk.yellow(`   ⚠ ${event.reflection.weaknesses[0]}`));
          }
          break;

        case 'llm_satisfied':
          console.log(chalk.green('\n✓ LLM is satisfied with the result'));
          console.log(chalk.gray(`  Reasoning: ${event.reasoning.slice(0, 150)}`));
          break;

        case 'llm_wants_another':
          console.log(chalk.cyan(`\n🔄 LLM wants to try another approach (generation ${event.generation})`));
          console.log(chalk.gray(`   Reason: ${event.reasoning.slice(0, 100)}`));
          console.log(chalk.gray(`   Next idea: ${event.nextIdea.slice(0, 100)}`));
          currentSpinner = ora(`Starting generation ${event.generation + 1}...`).start();
          break;

        case 'max_attempts_reached':
          currentSpinner?.stop();
          console.log(chalk.yellow('\n⚠ Maximum attempts reached'));
          if (event.wantsToContinue) {
            console.log(chalk.cyan('\n💡 LLM would like to continue experimenting:'));
            console.log(chalk.gray(`   ${event.reason}`));
          }
          break;

        case 'budget_exceeded':
          currentSpinner?.fail(`Budget exceeded: $${event.spent.toFixed(4)} of $${event.budget} spent`);
          break;

        case 'error':
          currentSpinner?.fail(event.message);
          break;
      }
    };

    console.log('');
    currentSpinner = ora('Starting experiments...').start();

    // Track if LLM wants to continue after max attempts
    let llmWantsToContinue = false;
    let continueReason = '';

    const wrappedHandleProgress = (event: ProgressEvent) => {
      // Capture max_attempts_reached for continue prompt
      if (event.type === 'max_attempts_reached' && event.wantsToContinue) {
        llmWantsToContinue = true;
        continueReason = event.reason;
      }
      handleProgress(event);
    };

    try {
      let result = await orchestrator.run({
        goal,
        projectRoot: cwd,
        config,
        llm: llmClient,
        maxGenerations: options.generations ? parseInt(options.generations, 10) : undefined,
        onProgress: wrappedHandleProgress,
        criteriaConfig,
        generatedTests,
        baseline,
        shouldStop: options.ui ? isStopRequested : undefined,
      });

      currentSpinner?.stop();

      // Check if LLM wants to continue and prompt user
      while (llmWantsToContinue && !result.success) {
        const shouldContinue = await promptContinue(continueReason);
        if (!shouldContinue) {
          break;
        }

        // Reset flags for next batch
        llmWantsToContinue = false;
        continueReason = '';

        console.log(chalk.cyan('\n🔄 Starting another batch of experiments...\n'));
        currentSpinner = ora('Continuing experiments...').start();

        // Run another batch
        result = await orchestrator.run({
          goal,
          projectRoot: cwd,
          config,
          llm: llmClient,
          maxGenerations: options.generations ? parseInt(options.generations, 10) : undefined,
          onProgress: wrappedHandleProgress,
          criteriaConfig,
          generatedTests,
          baseline,
          shouldStop: options.ui ? isStopRequested : undefined,
        });

        currentSpinner?.stop();
      }

      // Notify UI of completion
      if (options.ui) {
        completeRun(result.success);
      }

      printResult(result);
    } catch (error) {
      currentSpinner?.fail('Experiment failed');
      console.log(chalk.red(`\nError: ${error instanceof Error ? error.message : error}`));

      // Notify UI of failure
      if (options.ui) {
        completeRun(false);
      }

      process.exit(1);
    } finally {
      // Stop UI server on exit
      if (options.ui) {
        // Keep server running for a bit so user can see final state
        console.log(chalk.gray('\nDashboard will remain available for 30 seconds...'));
        setTimeout(async () => {
          await stopUIServer();
        }, 30000);
      }
    }
  });

function printResult(result: RunResult) {
  console.log(chalk.bold('\n━━━ Results ━━━\n'));

  if (result.success) {
    console.log(chalk.green('✓ Improvement successful!'));
  } else {
    console.log(chalk.yellow('⚠ No successful improvement found'));
  }

  console.log(chalk.gray(`\nGoal: ${result.goal.summary}`));
  console.log(chalk.gray(`Type: ${result.goal.type}`));
  console.log(chalk.gray(`Experiments run: ${result.experiments.length}`));
  console.log(chalk.gray(`Duration: ${(result.duration / 1000).toFixed(1)}s`));

  if (result.bestExperiment) {
    console.log(chalk.gray(`Best score: ${(result.bestExperiment.score * 100).toFixed(1)}%`));
  }

  if (result.changesApplied) {
    console.log(chalk.green('\nChanges have been applied to your working directory.'));
    console.log(chalk.gray('Review them with `git diff` and commit when ready.'));
  }

  console.log('');
}

/**
 * Interactive criteria setup flow
 */
async function setupCriteria(
  llmClient: ReturnType<typeof createLLMClient>,
  goal: { id: string; summary: string; description: string; type: string; scope: string },
  projectRoot: string,
  config: Awaited<ReturnType<typeof loadConfig>>
): Promise<{ criteriaConfig: CriteriaConfig; generatedTests: GeneratedTest[] }> {
  // 1. Ask user for scoring mode
  const scoringMode = await promptScoringMode();

  const criteria: Criterion[] = [];
  const criteriaGenerator = createCriteriaGenerator(llmClient);
  const testGenerator = createTestGenerator(llmClient);

  // Load codebase analysis and user metrics for context
  const codebaseAnalysis = loadCodebaseMemory(projectRoot);
  const userMetrics = loadUserMetrics(projectRoot);

  // 2. Generate/collect criteria based on mode
  if (scoringMode === 'subjective' || scoringMode === 'hybrid') {
    // LLM proposes criteria (with codebase context and user metrics)
    const proposalSpinner = ora('Generating acceptance criteria...').start();
    const proposals = await criteriaGenerator.proposeCriteria(goal as any, {
      codebaseAnalysis,
      userMetrics,
      projectRoot,
    });
    proposalSpinner.succeed(`Generated ${proposals.length} criteria proposals`);

    // User selects which to keep
    const selection = await promptCriteriaSelection(proposals);

    // Convert selected proposals to criteria
    const selectedCriteria = criteriaGenerator.convertToCriteria(proposals, selection.accepted);
    criteria.push(...selectedCriteria);
  }

  if (scoringMode === 'objective' || scoringMode === 'hybrid') {
    // User specifies metrics
    const userMetrics = await promptObjectiveMetrics();

    // Convert user metrics to criteria
    for (const metric of userMetrics) {
      const criterion = await criteriaGenerator.createCustomCriterion(metric, goal as any);
      criteria.push(criterion);
    }
  }

  // 3. Allow user to add custom criteria
  const customDescriptions = await promptCustomCriteria();
  for (const desc of customDescriptions) {
    const criterion = await criteriaGenerator.createCustomCriterion(desc, goal as any);
    criteria.push(criterion);
  }

  if (criteria.length === 0) {
    throw new Error('No criteria selected');
  }

  // 4. Generate tests for testable criteria
  const testSpinner = ora('Generating verification tests...').start();
  let generatedTests: GeneratedTest[] = [];

  try {
    generatedTests = await testGenerator.generateTests(criteria, goal as any, projectRoot);
    testSpinner.succeed(`Generated ${generatedTests.length} tests`);

    // Verify tests (optional - check they run)
    if (config.project.testCommand && generatedTests.length > 0) {
      const verifySpinner = ora('Verifying tests...').start();
      generatedTests = await testGenerator.verifyTests(
        generatedTests,
        projectRoot,
        config.project.testCommand
      );
      const passOnBaseline = generatedTests.filter(
        (t) => t.verificationResult?.passesOnBaseline
      ).length;
      verifySpinner.succeed('Tests verified');

      // Show summary and confirm
      const proceed = await promptTestConfirmation(generatedTests.length, passOnBaseline);
      if (!proceed) {
        // Clean up tests
        await testGenerator.cleanupTests(generatedTests, projectRoot);
        throw new Error('User cancelled');
      }

      // Write tests to disk (in test dir)
      await testGenerator.writeTests(generatedTests, projectRoot);
    }
  } catch (error) {
    testSpinner.fail('Test generation failed');
    console.log(chalk.yellow(`  ${error instanceof Error ? error.message : error}`));
    console.log(chalk.gray('  Continuing with LLM-as-judge only...'));
  }

  // 5. Build criteria config
  const criteriaConfig: CriteriaConfig = {
    goalId: goal.id as any,
    mode: scoringMode,
    criteria,
    requireBuildPass: !!config.project.buildCommand,
    requireExistingTestsPass: !!config.project.testCommand,
    minScore: config.evaluation.minScore,
    createdAt: Date.now(),
  };

  console.log(chalk.green(`\n✓ Criteria configured: ${criteria.length} total`));
  console.log(chalk.gray(`  Required: ${criteria.filter((c) => c.priority === 'required').length}`));
  console.log(chalk.gray(`  Bonus: ${criteria.filter((c) => c.priority === 'bonus').length}`));

  return { criteriaConfig, generatedTests };
}

/**
 * Prompt user if they want to continue experimenting
 */
async function promptContinue(reason: string): Promise<boolean> {
  console.log('');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(chalk.cyan('Would you like ASEF to continue experimenting? [Y/n] '), (answer) => {
      rl.close();
      const trimmed = answer.trim().toLowerCase();
      resolve(trimmed === '' || trimmed === 'y' || trimmed === 'yes');
    });
  });
}
