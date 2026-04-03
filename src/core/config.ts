/**
 * Configuration schema and loader for ASEF
 * Uses Zod for runtime validation and type inference
 */

import { z } from 'zod';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LLMProviderName } from './types.js';

// ============================================================================
// Schema Definitions
// ============================================================================

const projectConfigSchema = z.object({
  root: z.string().default('.'),
  branch: z.string().default('main'),
  buildCommand: z.string().optional(),
  testCommand: z.string().optional(),
  devCommand: z.string().optional(),
  startCommand: z.string().optional(),
});

const llmConfigSchema = z.object({
  provider: z.enum(['openrouter', 'anthropic', 'openai', 'ollama'] as const),
  model: z.string(),
  apiKey: z.string().optional(),
  baseUrl: z.string().optional(),
  maxTokens: z.number().positive().default(16000),
  temperature: z.number().min(0).max(2).default(0.7),
  /** Maximum budget in dollars. Experiments stop when this is exceeded. */
  budget: z.number().positive().optional(),
  /** Cost per 1 million input tokens (for budget tracking) */
  inputTokenCost: z.number().nonnegative().optional(),
  /** Cost per 1 million output tokens (for budget tracking) */
  outputTokenCost: z.number().nonnegative().optional(),
});

const isolationConfigSchema = z.object({
  strategy: z.enum(['git-branch', 'clone', 'docker'] as const).default('git-branch'),
  branchPrefix: z.string().default('asef/exp/'),
  workDir: z.string().optional(),
  dockerImage: z.string().optional(),
  cleanupOnSuccess: z.boolean().default(true),
  cleanupOnFailure: z.boolean().default(false),
});

const metricConfigSchema = z.object({
  type: z.enum(['tests', 'coverage', 'performance', 'bundle-size', 'llm-judge', 'custom'] as const),
  weight: z.number().min(0).max(1).default(1),
  name: z.string().optional(),
  criteria: z.array(z.string()).optional(),
  command: z.string().optional(),
  config: z.record(z.unknown()).optional(),
});

const evaluationConfigSchema = z.object({
  metrics: z.array(metricConfigSchema).default([{ type: 'tests', weight: 1 }]),
  baseline: z.string().default('main'),
  minScore: z.number().min(0).max(1).default(0.7),
  timeout: z.number().positive().default(300000), // 5 minutes
});

const experimentationConfigSchema = z.object({
  strategy: z.enum(['evolutionary', 'hill-climb', 'random'] as const).default('evolutionary'),
  populationSize: z.number().positive().default(3),
  /** Maximum generations/iterations to run (alias: maxAttempts) */
  generations: z.number().positive().default(5),
  /** Maximum attempts before stopping. Overrides generations if set. */
  maxAttempts: z.number().positive().optional(),
  mutationRate: z.number().min(0).max(1).default(0.3),
  eliteRatio: z.number().min(0).max(1).default(0.2),
  parallelExperiments: z.number().positive().default(1),
});

const memoryConfigSchema = z.object({
  adapter: z.enum(['sqlite', 'postgres', 'memory'] as const).default('sqlite'),
  path: z.string().default('./.asef/memory.db'),
  connectionString: z.string().optional(),
});

const safetyConfigSchema = z.object({
  maxFileChanges: z.number().positive().default(20),
  forbiddenPaths: z.array(z.string()).default(['*.env*', 'secrets/*', '*.pem', '*.key']),
  requireTests: z.boolean().default(true),
  humanApprovalFor: z.array(z.string()).default([]),
  maxExperimentTime: z.number().positive().default(600000), // 10 minutes
  /** Maximum concurrent child processes (prevents system overload) */
  maxProcesses: z.number().positive().default(10),
  /** Kill child processes on exit */
  cleanupOnExit: z.boolean().default(true),
});

export const asefConfigSchema = z.object({
  project: projectConfigSchema.default({}),
  llm: llmConfigSchema,
  isolation: isolationConfigSchema.default({}),
  evaluation: evaluationConfigSchema.default({}),
  experimentation: experimentationConfigSchema.default({}),
  memory: memoryConfigSchema.default({}),
  safety: safetyConfigSchema.default({}),
});

// ============================================================================
// Type Exports
// ============================================================================

export type ASEFConfig = z.infer<typeof asefConfigSchema>;
export type ProjectConfig = z.infer<typeof projectConfigSchema>;
export type LLMConfig = z.infer<typeof llmConfigSchema>;
export type IsolationConfig = z.infer<typeof isolationConfigSchema>;
export type EvaluationConfig = z.infer<typeof evaluationConfigSchema>;
export type ExperimentationConfig = z.infer<typeof experimentationConfigSchema>;
export type MemoryConfig = z.infer<typeof memoryConfigSchema>;
export type SafetyConfig = z.infer<typeof safetyConfigSchema>;
export type MetricConfig = z.infer<typeof metricConfigSchema>;

// ============================================================================
// Config Helper
// ============================================================================

/**
 * Helper function for defining config with type inference
 */
export function defineConfig(config: z.input<typeof asefConfigSchema>): ASEFConfig {
  return asefConfigSchema.parse(config);
}

// ============================================================================
// Config Loader
// ============================================================================

const CONFIG_FILES = [
  'asef.config.ts',
  'asef.config.js',
  'asef.config.mjs',
  'asef.config.json',
];

export interface LoadConfigOptions {
  cwd?: string;
  configPath?: string;
}

/**
 * Load ASEF configuration from file
 */
export async function loadConfig(options: LoadConfigOptions = {}): Promise<ASEFConfig> {
  const cwd = options.cwd ?? process.cwd();

  // If explicit config path provided, use it
  if (options.configPath) {
    const fullPath = resolve(cwd, options.configPath);
    if (!existsSync(fullPath)) {
      throw new Error(`Config file not found: ${fullPath}`);
    }
    return loadConfigFile(fullPath);
  }

  // Search for config file
  for (const filename of CONFIG_FILES) {
    const fullPath = resolve(cwd, filename);
    if (existsSync(fullPath)) {
      return loadConfigFile(fullPath);
    }
  }

  throw new Error(
    `No ASEF config file found. Create one of: ${CONFIG_FILES.join(', ')}`
  );
}

async function loadConfigFile(path: string): Promise<ASEFConfig> {
  if (path.endsWith('.json')) {
    const content = readFileSync(path, 'utf-8');
    const raw = JSON.parse(content);
    return asefConfigSchema.parse(raw);
  }

  // For JS/TS files, dynamic import
  const fileUrl = pathToFileURL(path).href;
  const module = await import(fileUrl);
  const raw = module.default ?? module;

  return asefConfigSchema.parse(raw);
}

// ============================================================================
// Config Validation
// ============================================================================

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateConfig(config: unknown): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const result = asefConfigSchema.safeParse(config);

  if (!result.success) {
    for (const issue of result.error.issues) {
      errors.push(`${issue.path.join('.')}: ${issue.message}`);
    }
    return { valid: false, errors, warnings };
  }

  const parsed = result.data;

  // Additional semantic validations
  if (parsed.llm.provider !== 'ollama' && !parsed.llm.apiKey) {
    warnings.push(
      `llm.apiKey not set. Make sure to set the appropriate environment variable ` +
        `(e.g., OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY)`
    );
  }

  if (parsed.isolation.strategy === 'docker' && !parsed.isolation.dockerImage) {
    warnings.push('isolation.dockerImage not set. A default image will be used.');
  }

  const totalWeight = parsed.evaluation.metrics.reduce((sum, m) => sum + m.weight, 0);
  if (Math.abs(totalWeight - 1) > 0.01) {
    warnings.push(
      `Metric weights sum to ${totalWeight.toFixed(2)} instead of 1. ` +
        `Weights will be normalized.`
    );
  }

  return { valid: true, errors, warnings };
}

// ============================================================================
// Environment Variable Resolution
// ============================================================================

/**
 * Resolve API key from environment if not set in config
 */
export function resolveApiKey(config: ASEFConfig): string | undefined {
  if (config.llm.apiKey) {
    return config.llm.apiKey;
  }

  const envVars: Record<LLMProviderName, string> = {
    openrouter: 'OPENROUTER_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
    openai: 'OPENAI_API_KEY',
    ollama: '', // Ollama doesn't need an API key
  };

  const envVar = envVars[config.llm.provider];
  if (envVar) {
    return process.env[envVar];
  }

  return undefined;
}

// ============================================================================
// Default Config
// ============================================================================

export const DEFAULT_CONFIG: Partial<z.input<typeof asefConfigSchema>> = {
  project: {
    root: '.',
    branch: 'main',
  },
  isolation: {
    strategy: 'git-branch',
    branchPrefix: 'asef/exp/',
  },
  evaluation: {
    metrics: [{ type: 'tests', weight: 1 }],
    minScore: 0.7,
  },
  experimentation: {
    strategy: 'evolutionary',
    populationSize: 3,
    generations: 5,
  },
  memory: {
    adapter: 'sqlite',
    path: './.asef/memory.db',
  },
};
