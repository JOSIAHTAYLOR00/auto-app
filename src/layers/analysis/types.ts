/**
 * Codebase Analysis Types
 * Types for understanding and documenting project structure and patterns
 */

export interface CodebaseAnalysis {
  generatedAt: string;
  updatedAt: string;

  /** LLM-generated deep analysis and summary */
  llmAnalysis?: LLMAnalysis;

  framework: FrameworkInfo;
  language: LanguageInfo;
  structure: ProjectStructure;
  routing: RoutingPatterns;
  imports: ImportConventions;
  components: ComponentPatterns;
  database: DatabasePatterns;
  styling: StylingPatterns;
  testing: TestingPatterns;
  keyFiles: KeyFile[];
  successfulPatterns: SuccessfulPattern[];
}

/**
 * LLM-generated deep analysis of the codebase
 */
export interface LLMAnalysis {
  /** High-level summary of what this application does */
  summary: string;

  /** Key architectural decisions and patterns */
  architecture: string;

  /** Database schema understanding (models, relationships) */
  dataModel?: string;

  /** API patterns and conventions */
  apiPatterns?: string;

  /** Authentication and authorization patterns */
  authPatterns?: string;

  /** Important business logic locations */
  businessLogic?: string;

  /** Common patterns to follow when adding new features */
  featurePatterns?: string;

  /** Gotchas, quirks, or important notes for developers */
  importantNotes?: string[];

  /** Files the LLM read during analysis */
  filesAnalyzed: string[];
}

export interface FrameworkInfo {
  name: string;
  version?: string;
  type: 'frontend' | 'backend' | 'fullstack' | 'library' | 'unknown';
  buildTool?: string;
  buildToolVersion?: string;
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'unknown';
  runtime?: string;
  runtimeVersion?: string;
}

export interface LanguageInfo {
  primary: 'typescript' | 'javascript' | 'mixed';
  version?: string;
  strictMode?: boolean;
  jsxSupport?: boolean;
  configFile?: string;
}

export interface ProjectStructure {
  rootDirs: DirectoryInfo[];
  entryPoints: string[];
  description?: string;
}

export interface DirectoryInfo {
  path: string;
  purpose: string;
  pattern?: string;
}

export interface RoutingPatterns {
  type: 'file-based' | 'config-based' | 'code-based' | 'none' | 'unknown';
  framework?: string;
  routesDir?: string;
  conventions: RoutingConvention[];
  examples: RouteExample[];
}

export interface RoutingConvention {
  pattern: string;
  description: string;
  example?: string;
}

export interface RouteExample {
  file: string;
  url: string;
  description?: string;
}

export interface ImportConventions {
  aliases: ImportAlias[];
  preferredStyle: 'relative' | 'absolute' | 'alias' | 'mixed';
  examples: ImportExample[];
  moduleSystem: 'esm' | 'commonjs' | 'mixed';
}

export interface ImportAlias {
  alias: string;
  path: string;
  source: 'tsconfig' | 'vite' | 'webpack' | 'other';
}

export interface ImportExample {
  description: string;
  code: string;
}

export interface ComponentPatterns {
  style: 'function' | 'arrow' | 'class' | 'mixed';
  exportStyle: 'default' | 'named' | 'mixed';
  namingConvention: 'PascalCase' | 'camelCase' | 'kebab-case' | 'mixed';
  fileNaming: 'PascalCase' | 'camelCase' | 'kebab-case' | 'mixed';
  propsPattern?: string;
  stateManagement?: string;
  examples: ComponentExample[];
}

export interface ComponentExample {
  name: string;
  description: string;
  code: string;
}

export interface DatabasePatterns {
  orm?: string;
  ormVersion?: string;
  schemaLocation?: string;
  clientLocation?: string;
  migrationPattern?: string;
  accessPattern?: string;
  examples: DatabaseExample[];
}

export interface DatabaseExample {
  description: string;
  code: string;
}

export interface StylingPatterns {
  approach: 'tailwind' | 'css-modules' | 'styled-components' | 'emotion' | 'sass' | 'css' | 'mixed' | 'none';
  framework?: string;
  configFile?: string;
  conventions: string[];
  examples: StylingExample[];
}

export interface StylingExample {
  description: string;
  code: string;
}

export interface TestingPatterns {
  framework?: string;
  frameworkVersion?: string;
  e2eFramework?: string;
  testDir?: string;
  testFilePattern?: string;
  conventions: string[];
  examples: TestExample[];
}

export interface TestExample {
  description: string;
  code: string;
}

export interface KeyFile {
  path: string;
  purpose: string;
  importance: 'critical' | 'important' | 'reference';
}

export interface SuccessfulPattern {
  timestamp: string;
  goal: string;
  approach: string;
  filesChanged: string[];
  notes?: string;
}

/**
 * Detection result from individual detectors
 */
export interface DetectionResult<T> {
  success: boolean;
  data?: T;
  confidence: 'high' | 'medium' | 'low';
  source?: string;
  error?: string;
}

/**
 * File sample for analysis
 */
export interface FileSample {
  path: string;
  content: string;
  language?: string;
}
