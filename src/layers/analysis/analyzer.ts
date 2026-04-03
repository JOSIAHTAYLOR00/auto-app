/**
 * Codebase Analyzer
 * Main orchestrator for codebase analysis
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import type {
  CodebaseAnalysis,
  FileSample,
  ProjectStructure,
  DirectoryInfo,
  LanguageInfo,
  KeyFile,
  LLMAnalysis,
} from './types.js';
import { detectFramework } from './detectors/framework.js';
import { detectRouting } from './detectors/routing.js';
import { detectImports } from './detectors/imports.js';
import { detectComponents } from './detectors/components.js';
import { detectDatabase } from './detectors/database.js';
import { detectTesting } from './detectors/testing.js';
import { detectStyling } from './detectors/styling.js';
import { getLogger } from '../../core/logger.js';
import type { LLMClient } from '../../llm/types.js';

const logger = getLogger();

interface AnalyzerOptions {
  maxFileSamples?: number;
  maxFileSize?: number;
  includePatterns?: string[];
  excludePatterns?: string[];
  /** LLM client for deep analysis - if not provided, only programmatic analysis is done */
  llm?: LLMClient;
}

const DEFAULT_OPTIONS: Required<AnalyzerOptions> = {
  maxFileSamples: 50,
  maxFileSize: 100 * 1024, // 100KB
  includePatterns: ['*.ts', '*.tsx', '*.js', '*.jsx', '*.svelte', '*.vue', '*.astro'],
  excludePatterns: [
    'node_modules',
    'dist',
    'build',
    '.git',
    '.next',
    '.nuxt',
    '.svelte-kit',
    'coverage',
    '*.min.js',
    '*.bundle.js',
    '*.d.ts',
  ],
};

/**
 * Analyze a codebase and return structured analysis
 */
export async function analyzeCodebase(
  projectRoot: string,
  options: AnalyzerOptions = {}
): Promise<CodebaseAnalysis> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const startTime = Date.now();

  logger.info('Starting codebase analysis...');

  // Collect file samples
  logger.debug('Collecting file samples...');
  const fileSamples = collectFileSamples(projectRoot, opts);
  logger.debug(`Collected ${fileSamples.length} file samples`);

  // Detect framework
  logger.debug('Detecting framework...');
  const frameworkResult = await detectFramework(projectRoot);
  const framework = frameworkResult.data ?? {
    name: 'Unknown',
    type: 'unknown' as const,
    packageManager: 'npm' as const,
  };
  logger.info(`Detected framework: ${framework.name}`);

  // Detect language info
  logger.debug('Detecting language...');
  const language = detectLanguage(projectRoot, fileSamples);

  // Detect project structure
  logger.debug('Analyzing project structure...');
  const structure = analyzeProjectStructure(projectRoot);

  // Run all detectors in parallel
  logger.debug('Running pattern detectors...');
  const [routingResult, importsResult, componentsResult, databaseResult, testingResult, stylingResult] =
    await Promise.all([
      detectRouting(projectRoot, framework),
      detectImports(projectRoot, fileSamples),
      detectComponents(projectRoot, framework, fileSamples),
      detectDatabase(projectRoot, fileSamples),
      detectTesting(projectRoot, fileSamples),
      detectStyling(projectRoot, fileSamples),
    ]);

  // Extract key files
  logger.debug('Identifying key files...');
  const keyFiles = identifyKeyFiles(projectRoot, framework.name);

  const analysis: CodebaseAnalysis = {
    generatedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    framework,
    language,
    structure,
    routing: routingResult.data ?? {
      type: 'unknown',
      conventions: [],
      examples: [],
    },
    imports: importsResult.data ?? {
      aliases: [],
      preferredStyle: 'mixed',
      examples: [],
      moduleSystem: 'esm',
    },
    components: componentsResult.data ?? {
      style: 'function',
      exportStyle: 'default',
      namingConvention: 'PascalCase',
      fileNaming: 'PascalCase',
      examples: [],
    },
    database: databaseResult.data ?? {
      examples: [],
    },
    styling: stylingResult.data ?? {
      approach: 'none',
      conventions: [],
      examples: [],
    },
    testing: testingResult.data ?? {
      conventions: [],
      examples: [],
    },
    keyFiles,
    successfulPatterns: [],
  };

  // Run LLM deep analysis if LLM client is provided
  if (opts.llm) {
    logger.info('Running LLM deep analysis...');
    try {
      const llmAnalysis = await performLLMAnalysis(
        opts.llm,
        projectRoot,
        analysis,
        fileSamples
      );
      analysis.llmAnalysis = llmAnalysis;
      logger.info('LLM deep analysis complete');
    } catch (error) {
      logger.warn('LLM analysis failed, continuing with programmatic analysis only', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const duration = Date.now() - startTime;
  logger.info(`Codebase analysis completed in ${duration}ms`);

  return analysis;
}

/**
 * Collect file samples for analysis
 */
function collectFileSamples(projectRoot: string, options: Required<AnalyzerOptions>): FileSample[] {
  const samples: FileSample[] = [];
  const visited = new Set<string>();

  function shouldInclude(path: string): boolean {
    const relativePath = relative(projectRoot, path);

    // Check exclusions
    for (const pattern of options.excludePatterns) {
      if (pattern.startsWith('*')) {
        // Extension pattern
        if (path.endsWith(pattern.slice(1))) return false;
      } else {
        // Directory/file pattern
        if (relativePath.includes(pattern)) return false;
      }
    }

    return true;
  }

  function scanDirectory(dir: string, depth = 0): void {
    if (depth > 10) return; // Limit recursion depth
    if (samples.length >= options.maxFileSamples) return;

    try {
      const entries = readdirSync(dir);

      for (const entry of entries) {
        if (samples.length >= options.maxFileSamples) break;

        const fullPath = join(dir, entry);
        if (visited.has(fullPath)) continue;
        visited.add(fullPath);

        if (!shouldInclude(fullPath)) continue;

        try {
          const stat = statSync(fullPath);

          if (stat.isDirectory()) {
            scanDirectory(fullPath, depth + 1);
          } else if (stat.isFile()) {
            const ext = extname(entry);
            const codeExtensions = ['.ts', '.tsx', '.js', '.jsx', '.svelte', '.vue', '.astro', '.json'];

            if (codeExtensions.includes(ext) && stat.size <= options.maxFileSize) {
              try {
                const content = readFileSync(fullPath, 'utf-8');
                samples.push({
                  path: fullPath,
                  content,
                  language: ext.slice(1),
                });
              } catch {
                // Skip unreadable files
              }
            }
          }
        } catch {
          // Skip files we can't stat
        }
      }
    } catch {
      // Skip directories we can't read
    }
  }

  // Start scanning from common source directories
  const priorityDirs = ['app', 'src', 'lib', 'components', 'pages', 'routes'];
  for (const dir of priorityDirs) {
    const fullPath = join(projectRoot, dir);
    if (existsSync(fullPath)) {
      scanDirectory(fullPath);
    }
  }

  // Then scan root if needed
  if (samples.length < options.maxFileSamples) {
    scanDirectory(projectRoot);
  }

  return samples;
}

/**
 * Detect language configuration
 */
function detectLanguage(projectRoot: string, samples: FileSample[]): LanguageInfo {
  let primary: LanguageInfo['primary'] = 'javascript';
  let version: string | undefined;
  let strictMode = false;
  let jsxSupport = false;
  let configFile: string | undefined;

  // Check for TypeScript
  const tsConfigPath = join(projectRoot, 'tsconfig.json');
  if (existsSync(tsConfigPath)) {
    primary = 'typescript';
    configFile = 'tsconfig.json';

    try {
      const content = readFileSync(tsConfigPath, 'utf-8');
      const config = JSON.parse(content);

      if (config.compilerOptions?.strict) {
        strictMode = true;
      }
      if (config.compilerOptions?.jsx) {
        jsxSupport = true;
      }
      if (config.compilerOptions?.target) {
        // Extract version from target (e.g., ES2022 -> 2022)
        const targetMatch = config.compilerOptions.target.match(/ES(\d{4}|\d)/i);
        if (targetMatch) {
          version = targetMatch[1];
        }
      }
    } catch {
      // Ignore parse errors
    }
  }

  // Count file types to determine if mixed
  const tsCount = samples.filter((f) => f.path.endsWith('.ts') || f.path.endsWith('.tsx')).length;
  const jsCount = samples.filter((f) => f.path.endsWith('.js') || f.path.endsWith('.jsx')).length;

  if (tsCount > 0 && jsCount > 0) {
    // If significant JS files alongside TS, it's mixed
    if (jsCount / (tsCount + jsCount) > 0.2) {
      primary = 'mixed';
    }
  } else if (jsCount > 0 && tsCount === 0) {
    primary = 'javascript';
  }

  // Check for JSX support in non-TS projects
  if (!jsxSupport) {
    jsxSupport = samples.some((f) => f.path.endsWith('.jsx') || f.path.endsWith('.tsx'));
  }

  return {
    primary,
    version,
    strictMode,
    jsxSupport,
    configFile,
  };
}

/**
 * Analyze project structure
 */
function analyzeProjectStructure(projectRoot: string): ProjectStructure {
  const rootDirs: DirectoryInfo[] = [];
  const entryPoints: string[] = [];

  // Common directory patterns
  const dirPatterns: Record<string, string> = {
    'app': 'Application code (Remix/Next.js app router)',
    'src': 'Source code',
    'pages': 'Page components (Next.js pages router)',
    'routes': 'Route handlers',
    'components': 'Reusable UI components',
    'lib': 'Utility libraries and helpers',
    'utils': 'Utility functions',
    'hooks': 'Custom React hooks',
    'services': 'Service layer / API clients',
    'api': 'API routes or handlers',
    'models': 'Data models',
    'types': 'TypeScript type definitions',
    'styles': 'Style files',
    'public': 'Static assets',
    'assets': 'Asset files (images, fonts, etc.)',
    'tests': 'Test files',
    '__tests__': 'Test files (Jest convention)',
    'e2e': 'End-to-end tests',
    'prisma': 'Prisma schema and migrations',
    'drizzle': 'Drizzle schema and migrations',
  };

  try {
    const entries = readdirSync(projectRoot);

    for (const entry of entries) {
      const fullPath = join(projectRoot, entry);

      try {
        const stat = statSync(fullPath);
        if (!stat.isDirectory()) continue;
        if (entry.startsWith('.') || entry === 'node_modules') continue;

        const purpose = dirPatterns[entry] || 'Project directory';
        rootDirs.push({
          path: entry,
          purpose,
        });
      } catch {
        // Skip directories we can't stat
      }
    }
  } catch {
    // Ignore errors
  }

  // Detect entry points
  const entryPointFiles = [
    'app/root.tsx',
    'app/entry.server.tsx',
    'app/entry.client.tsx',
    'src/main.tsx',
    'src/main.ts',
    'src/index.tsx',
    'src/index.ts',
    'src/App.tsx',
    'pages/_app.tsx',
    'pages/_document.tsx',
    'index.ts',
    'index.js',
    'server.ts',
    'server.js',
  ];

  for (const file of entryPointFiles) {
    if (existsSync(join(projectRoot, file))) {
      entryPoints.push(file);
    }
  }

  return {
    rootDirs,
    entryPoints,
    description: generateStructureDescription(rootDirs),
  };
}

/**
 * Generate a description of the project structure
 */
function generateStructureDescription(dirs: DirectoryInfo[]): string {
  if (dirs.length === 0) return 'Minimal project structure';

  const hasApp = dirs.some((d) => d.path === 'app');
  const hasSrc = dirs.some((d) => d.path === 'src');
  const hasPages = dirs.some((d) => d.path === 'pages');

  if (hasApp && !hasPages) {
    return 'App-based structure (Remix or Next.js App Router)';
  }
  if (hasPages) {
    return 'Pages-based structure (Next.js Pages Router)';
  }
  if (hasSrc) {
    return 'Standard src-based structure';
  }

  return 'Custom project structure';
}

/**
 * Identify key files in the project
 */
function identifyKeyFiles(projectRoot: string, frameworkName: string): KeyFile[] {
  const keyFiles: KeyFile[] = [];

  // Framework-agnostic key files
  const criticalFiles: Array<{ path: string; purpose: string }> = [
    { path: 'package.json', purpose: 'Package configuration and dependencies' },
    { path: 'tsconfig.json', purpose: 'TypeScript configuration' },
  ];

  // Framework-specific key files
  const frameworkFiles: Record<string, Array<{ path: string; purpose: string; importance: KeyFile['importance'] }>> = {
    'Remix': [
      { path: 'app/root.tsx', purpose: 'Root layout component', importance: 'critical' },
      { path: 'app/entry.server.tsx', purpose: 'Server entry point', importance: 'important' },
      { path: 'app/entry.client.tsx', purpose: 'Client entry point', importance: 'important' },
      { path: 'remix.config.js', purpose: 'Remix configuration', importance: 'important' },
      { path: 'vite.config.ts', purpose: 'Vite build configuration', importance: 'reference' },
    ],
    'Next.js': [
      { path: 'app/layout.tsx', purpose: 'Root layout (App Router)', importance: 'critical' },
      { path: 'pages/_app.tsx', purpose: 'App wrapper (Pages Router)', importance: 'critical' },
      { path: 'next.config.js', purpose: 'Next.js configuration', importance: 'important' },
      { path: 'next.config.mjs', purpose: 'Next.js configuration', importance: 'important' },
    ],
    'SvelteKit': [
      { path: 'src/routes/+layout.svelte', purpose: 'Root layout', importance: 'critical' },
      { path: 'svelte.config.js', purpose: 'SvelteKit configuration', importance: 'important' },
    ],
    'Astro': [
      { path: 'astro.config.mjs', purpose: 'Astro configuration', importance: 'important' },
      { path: 'src/layouts/Layout.astro', purpose: 'Base layout', importance: 'important' },
    ],
  };

  // Add critical files
  for (const file of criticalFiles) {
    if (existsSync(join(projectRoot, file.path))) {
      keyFiles.push({
        path: file.path,
        purpose: file.purpose,
        importance: 'critical',
      });
    }
  }

  // Add framework-specific files
  const frameworkSpecific = frameworkFiles[frameworkName] || [];
  for (const file of frameworkSpecific) {
    if (existsSync(join(projectRoot, file.path))) {
      keyFiles.push({
        path: file.path,
        purpose: file.purpose,
        importance: file.importance,
      });
    }
  }

  // Add common reference files
  const referenceFiles = [
    { path: 'tailwind.config.ts', purpose: 'Tailwind CSS configuration' },
    { path: 'tailwind.config.js', purpose: 'Tailwind CSS configuration' },
    { path: 'prisma/schema.prisma', purpose: 'Prisma database schema' },
    { path: 'drizzle/schema.ts', purpose: 'Drizzle database schema' },
    { path: '.env.example', purpose: 'Environment variables template' },
    { path: 'vitest.config.ts', purpose: 'Vitest test configuration' },
    { path: 'jest.config.js', purpose: 'Jest test configuration' },
    { path: 'playwright.config.ts', purpose: 'Playwright E2E configuration' },
  ];

  for (const file of referenceFiles) {
    if (existsSync(join(projectRoot, file.path))) {
      keyFiles.push({
        path: file.path,
        purpose: file.purpose,
        importance: 'reference',
      });
    }
  }

  return keyFiles;
}

// ============================================================================
// LLM Deep Analysis
// ============================================================================

const LLM_ANALYSIS_SYSTEM_PROMPT = `You are an expert software architect analyzing a codebase. Your goal is to create a comprehensive understanding that will help an AI assistant generate code that perfectly matches the project's patterns and conventions.

Be thorough but concise. Focus on information that would be essential for someone new to the codebase to understand how to add features correctly.`;

const LLM_ANALYSIS_PROMPT = `Analyze this codebase and create a comprehensive summary for long-term context.

## Detected Information (Programmatic)
{{programmaticAnalysis}}

## Key Files to Analyze
{{keyFilesContent}}

## Sample Code Files
{{sampleFiles}}

---

Based on the above, provide a detailed analysis in the following JSON format:

\`\`\`json
{
  "summary": "2-3 sentences describing what this application does and its purpose",
  "architecture": "Describe the overall architecture, key patterns used, and how different parts of the app connect. Include routing patterns, data flow, and any important architectural decisions.",
  "dataModel": "If there's a database, describe the key models/tables, their relationships, and how data is typically accessed. Include specific model names and fields that are important.",
  "apiPatterns": "Describe how API routes are structured, authentication patterns, request/response formats, error handling conventions.",
  "authPatterns": "Describe authentication and authorization patterns if present (sessions, JWT, OAuth, etc.)",
  "businessLogic": "Identify where key business logic lives and any important patterns to follow when adding features",
  "featurePatterns": "Step-by-step guide for adding a new feature to this codebase. Include file locations, naming conventions, and patterns to follow.",
  "importantNotes": ["Array of gotchas, quirks, or important notes that a developer should know"]
}
\`\`\`

IMPORTANT:
- Be specific with file paths and code patterns
- Include actual model/table names from the schema
- Reference specific files when describing patterns
- Focus on actionable information for code generation`;

/**
 * Perform LLM-powered deep analysis of the codebase
 */
async function performLLMAnalysis(
  llm: LLMClient,
  projectRoot: string,
  programmaticAnalysis: CodebaseAnalysis,
  fileSamples: FileSample[]
): Promise<LLMAnalysis> {
  // Collect key files to send to LLM
  const keyFilesContent = await collectKeyFilesForLLM(projectRoot, programmaticAnalysis);
  const filesAnalyzed = keyFilesContent.map((f) => f.path);

  // Format programmatic analysis for context
  const programmaticContext = formatProgrammaticAnalysis(programmaticAnalysis);

  // Select relevant sample files (prioritize routes, models, services)
  const relevantSamples = selectRelevantSamples(fileSamples, programmaticAnalysis);

  // Build the prompt
  const prompt = LLM_ANALYSIS_PROMPT
    .replace('{{programmaticAnalysis}}', programmaticContext)
    .replace('{{keyFilesContent}}', formatFilesForPrompt(keyFilesContent))
    .replace('{{sampleFiles}}', formatFilesForPrompt(relevantSamples.slice(0, 10)));

  // Call LLM
  const response = await llm.ask(prompt, LLM_ANALYSIS_SYSTEM_PROMPT);

  // Parse response
  const analysis = parseLLMAnalysisResponse(response);
  analysis.filesAnalyzed = filesAnalyzed;

  return analysis;
}

/**
 * Collect key files that the LLM should analyze
 */
async function collectKeyFilesForLLM(
  projectRoot: string,
  analysis: CodebaseAnalysis
): Promise<Array<{ path: string; content: string }>> {
  const files: Array<{ path: string; content: string }> = [];
  const maxFileSize = 50000; // 50KB max per file

  // Priority files to always include
  const priorityFiles = [
    // Database schema
    'prisma/schema.prisma',
    'drizzle/schema.ts',
    'drizzle/schema/index.ts',
    'src/db/schema.ts',
    'db/schema.ts',
    // Root/layout files
    'app/root.tsx',
    'app/layout.tsx',
    'src/App.tsx',
    'pages/_app.tsx',
    // Auth files
    'app/lib/auth.server.ts',
    'app/lib/session.server.ts',
    'lib/auth.ts',
    'src/lib/auth.ts',
    // Database client
    'app/lib/db.server.ts',
    'lib/db.ts',
    'src/lib/db.ts',
    // Config files
    'package.json',
    'tsconfig.json',
  ];

  // Also include files from key files list
  for (const keyFile of analysis.keyFiles) {
    if (!priorityFiles.includes(keyFile.path)) {
      priorityFiles.push(keyFile.path);
    }
  }

  // Read priority files
  for (const filePath of priorityFiles) {
    const fullPath = join(projectRoot, filePath);
    if (existsSync(fullPath)) {
      try {
        const stat = statSync(fullPath);
        if (stat.isFile() && stat.size <= maxFileSize) {
          const content = readFileSync(fullPath, 'utf-8');
          files.push({ path: filePath, content });
        }
      } catch {
        // Skip unreadable files
      }
    }
  }

  // Look for route files to understand API patterns
  const routePatterns = [
    'app/routes/*.tsx',
    'app/routes/*.ts',
    'pages/api/*.ts',
    'src/routes/*.ts',
  ];

  for (const pattern of routePatterns) {
    const dir = join(projectRoot, pattern.split('/*')[0]);
    if (existsSync(dir)) {
      try {
        const entries = readdirSync(dir);
        for (const entry of entries.slice(0, 5)) {
          // Limit to 5 route files
          if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
            const filePath = join(pattern.split('/*')[0], entry);
            const fullPath = join(projectRoot, filePath);
            try {
              const stat = statSync(fullPath);
              if (stat.isFile() && stat.size <= maxFileSize) {
                const content = readFileSync(fullPath, 'utf-8');
                if (!files.some((f) => f.path === filePath)) {
                  files.push({ path: filePath, content });
                }
              }
            } catch {
              // Skip
            }
          }
        }
      } catch {
        // Skip
      }
    }
  }

  return files;
}

/**
 * Format programmatic analysis for LLM context
 */
function formatProgrammaticAnalysis(analysis: CodebaseAnalysis): string {
  const lines: string[] = [];

  lines.push(`Framework: ${analysis.framework.name} (${analysis.framework.type})`);
  lines.push(`Language: ${analysis.language.primary}`);
  lines.push(`Package Manager: ${analysis.framework.packageManager}`);

  if (analysis.routing.type !== 'unknown') {
    lines.push(`Routing: ${analysis.routing.type} (${analysis.routing.routesDir || 'unknown dir'})`);
  }

  if (analysis.database.orm) {
    lines.push(`Database ORM: ${analysis.database.orm}`);
    if (analysis.database.schemaLocation) {
      lines.push(`Schema: ${analysis.database.schemaLocation}`);
    }
  }

  if (analysis.imports.aliases.length > 0) {
    lines.push(`Import Aliases: ${analysis.imports.aliases.map((a) => `${a.alias} -> ${a.path}`).join(', ')}`);
  }

  if (analysis.styling.approach !== 'none') {
    lines.push(`Styling: ${analysis.styling.approach}`);
  }

  if (analysis.testing.framework) {
    lines.push(`Testing: ${analysis.testing.framework}`);
  }

  return lines.join('\n');
}

/**
 * Select relevant sample files for LLM analysis
 */
function selectRelevantSamples(
  samples: FileSample[],
  analysis: CodebaseAnalysis
): FileSample[] {
  // Prioritize certain file types
  const priority = (sample: FileSample): number => {
    const path = sample.path.toLowerCase();
    let score = 0;

    // High priority: routes, models, services
    if (path.includes('route')) score += 10;
    if (path.includes('model')) score += 8;
    if (path.includes('service')) score += 7;
    if (path.includes('api')) score += 6;
    if (path.includes('auth')) score += 5;
    if (path.includes('db') || path.includes('database')) score += 5;

    // Medium priority: lib, util, hook
    if (path.includes('lib/')) score += 3;
    if (path.includes('util')) score += 2;
    if (path.includes('hook')) score += 2;

    // Lower priority: components, tests
    if (path.includes('component')) score += 1;
    if (path.includes('test')) score -= 5;

    return score;
  };

  return [...samples].sort((a, b) => priority(b) - priority(a));
}

/**
 * Format files for the LLM prompt
 */
function formatFilesForPrompt(files: Array<{ path: string; content: string }>): string {
  return files
    .map((f) => {
      // Truncate very long files
      let content = f.content;
      if (content.length > 10000) {
        content = content.slice(0, 10000) + '\n\n... (truncated)';
      }
      return `### ${f.path}\n\`\`\`\n${content}\n\`\`\``;
    })
    .join('\n\n');
}

/**
 * Parse the LLM response into LLMAnalysis
 */
function parseLLMAnalysisResponse(response: string): LLMAnalysis {
  // Try to extract JSON from the response
  const jsonMatch = response.match(/```json\s*([\s\S]*?)```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      return {
        summary: parsed.summary || 'No summary provided',
        architecture: parsed.architecture || 'No architecture description provided',
        dataModel: parsed.dataModel,
        apiPatterns: parsed.apiPatterns,
        authPatterns: parsed.authPatterns,
        businessLogic: parsed.businessLogic,
        featurePatterns: parsed.featurePatterns,
        importantNotes: Array.isArray(parsed.importantNotes) ? parsed.importantNotes : [],
        filesAnalyzed: [],
      };
    } catch {
      logger.warn('Failed to parse LLM analysis JSON, extracting text');
    }
  }

  // Fallback: try to parse as raw JSON
  try {
    const parsed = JSON.parse(response);
    return {
      summary: parsed.summary || 'No summary provided',
      architecture: parsed.architecture || 'No architecture description provided',
      dataModel: parsed.dataModel,
      apiPatterns: parsed.apiPatterns,
      authPatterns: parsed.authPatterns,
      businessLogic: parsed.businessLogic,
      featurePatterns: parsed.featurePatterns,
      importantNotes: Array.isArray(parsed.importantNotes) ? parsed.importantNotes : [],
      filesAnalyzed: [],
    };
  } catch {
    // If all parsing fails, create a basic analysis from the text
    return {
      summary: 'Analysis could not be fully parsed. Raw response available.',
      architecture: response.slice(0, 2000),
      importantNotes: [],
      filesAnalyzed: [],
    };
  }
}
