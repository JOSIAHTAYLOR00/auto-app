// ASEF Configuration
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
    buildCommand: 'npm run build',

    // Test command (optional - auto-detected if not set)
    testCommand: 'npm test',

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
    budget: 10.00,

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
      { type: 'tests', weight: 0.5 },
      { type: 'performance', weight: 0.3 },
      {
        type: 'llm-judge',
        weight: 0.2,
        criteria: ['code-quality'],
        // name: 'Code Quality Judge',  // Custom name (optional)
      },
      // Coverage metric example:
      // { type: 'coverage', weight: 0.2 },

      // Bundle size metric example:
      // { type: 'bundle-size', weight: 0.1 },

      // Custom metric example:
      // {
      //   type: 'custom',
      //   name: 'Lighthouse Score',
      //   weight: 0.1,
      //   command: 'npm run lighthouse -- --output=json',
      //   config: { minScore: 90 },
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
    generations: 15,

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
