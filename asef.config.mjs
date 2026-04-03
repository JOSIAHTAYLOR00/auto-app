// @ts-check

/** @type {import('asef').ASEFConfig} */
export default {
  // Target project configuration
  project: {
    root: '.',
    branch: 'main',
    buildCommand: 'npm run build',
    testCommand: 'npm test',
  },

  // LLM Configuration
  llm: {
    provider: 'openrouter',
    model: 'anthropic/claude-sonnet-4',
    // apiKey: process.env.OPENROUTER_API_KEY,
    // budget: 1.00,              // Max dollars to spend (stops when exceeded)
    // inputTokenCost: 3,         // Cost per 1M input tokens (optional override)
    // outputTokenCost: 15,       // Cost per 1M output tokens (optional override)
  },

  // Experiment isolation strategy
  isolation: {
    strategy: 'git-branch',
    branchPrefix: 'asef/exp/',
    cleanupOnSuccess: true,
    cleanupOnFailure: false,
  },

  // Evaluation metrics
  evaluation: {
    metrics: [
      { type: 'tests', weight: 0.5 },
      { type: 'performance', weight: 0.3 },
      { type: 'llm-judge', weight: 0.2, criteria: ['code-quality'] },
    ],
    baseline: 'main',
    minScore: 0.7,
  },

  // Experimentation settings
  experimentation: {
    strategy: 'evolutionary',
    populationSize: 3,
    generations: 5,             // Max iterations (alias for maxAttempts)
    // maxAttempts: 10,         // Hard limit on attempts (overrides generations)
  },

  // Memory/persistence
  memory: {
    adapter: 'sqlite',
    path: './.asef/memory.db',
  },

  // Safety guardrails
  safety: {
    maxFileChanges: 20,
    forbiddenPaths: ['*.env*', 'secrets/*', '*.pem', '*.key'],
    requireTests: true,
  },
};
