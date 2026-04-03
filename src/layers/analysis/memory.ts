/**
 * Codebase Memory Manager
 * Handles reading, writing, and formatting CODEBASE.md
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import type { CodebaseAnalysis, SuccessfulPattern } from './types.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger();

const CODEBASE_FILE = '.asef/CODEBASE.md';
const METRICS_FILE = '.asef/METRICS.md';
const ASEF_GITIGNORE_ENTRY = '\n# ASEF\n.asef/\n';

/**
 * User-defined success metric
 */
export interface UserMetric {
  description: string;
  priority: 'required' | 'recommended';
  category: 'build' | 'tests' | 'quality' | 'performance' | 'custom';
}

/**
 * Default METRICS.md template content
 */
const DEFAULT_METRICS_TEMPLATE = `# Success Metrics

This file defines success criteria that ASEF will **always** include when generating acceptance criteria for experiments.

Edit this file to customize the baseline requirements for your project.

---

## Required Metrics

These metrics **must pass** for any experiment to be considered successful.

### Build & Type Safety
- [ ] Code must compile without errors
- [ ] TypeScript type checking must pass (\`tsc --noEmit\`)
- [ ] No new TypeScript errors introduced

### Tests
- [ ] All existing tests must pass
- [ ] No test regressions allowed

---

## Recommended Metrics

These metrics are **nice-to-have** and improve the experiment score if met.

### Code Quality
- [ ] No new ESLint warnings or errors
- [ ] Follow existing code patterns and conventions

### Performance
- [ ] No significant bundle size increases (>5%)
- [ ] No obvious performance regressions

---

## Custom Metrics

Add your own project-specific metrics below:

<!-- Example:
### Security
- [ ] No hardcoded secrets or API keys
- [ ] Input validation on all user inputs

### Accessibility
- [ ] New UI components must be keyboard navigable
- [ ] Images must have alt text
-->

---

*This file is read by ASEF when generating acceptance criteria.*
*Lines starting with \`- [ ]\` or \`- [x]\` are parsed as metrics.*
*Metrics under "Required" are mandatory; metrics under "Recommended" are bonus points.*
`;

/**
 * Check if CODEBASE.md exists for a project
 */
export function hasCodebaseMemory(projectRoot: string): boolean {
  return existsSync(join(projectRoot, CODEBASE_FILE));
}

/**
 * Load codebase analysis from CODEBASE.md
 * Returns null if file doesn't exist or can't be parsed
 */
export function loadCodebaseMemory(projectRoot: string): CodebaseAnalysis | null {
  const filePath = join(projectRoot, CODEBASE_FILE);

  if (!existsSync(filePath)) {
    return null;
  }

  try {
    const content = readFileSync(filePath, 'utf-8');
    return parseCodebaseMarkdown(content);
  } catch (error) {
    logger.warn(`Failed to load CODEBASE.md: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/**
 * Save codebase analysis to CODEBASE.md
 */
export function saveCodebaseMemory(projectRoot: string, analysis: CodebaseAnalysis): void {
  const filePath = join(projectRoot, CODEBASE_FILE);
  const dir = dirname(filePath);

  // Ensure directory exists
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const content = formatCodebaseMarkdown(analysis);
  writeFileSync(filePath, content, 'utf-8');
  logger.info(`Saved codebase analysis to ${CODEBASE_FILE}`);

  // Ensure .asef/ is in gitignore
  ensureGitignore(projectRoot);
}

/**
 * Ensure .asef/ is added to the project's .gitignore
 */
function ensureGitignore(projectRoot: string): void {
  const gitignorePath = join(projectRoot, '.gitignore');

  try {
    if (existsSync(gitignorePath)) {
      const content = readFileSync(gitignorePath, 'utf-8');
      if (!content.includes('.asef/')) {
        appendFileSync(gitignorePath, ASEF_GITIGNORE_ENTRY);
        logger.debug('Added .asef/ to .gitignore');
      }
    } else {
      // Create .gitignore with ASEF entry
      writeFileSync(gitignorePath, ASEF_GITIGNORE_ENTRY.trim() + '\n');
      logger.debug('Created .gitignore with .asef/ entry');
    }
  } catch (error) {
    logger.warn('Failed to update .gitignore', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Append a successful pattern to CODEBASE.md
 */
export function appendSuccessfulPattern(projectRoot: string, pattern: SuccessfulPattern): void {
  const analysis = loadCodebaseMemory(projectRoot);

  if (!analysis) {
    logger.warn('No CODEBASE.md found, cannot append pattern');
    return;
  }

  analysis.successfulPatterns.push(pattern);
  analysis.updatedAt = new Date().toISOString();

  saveCodebaseMemory(projectRoot, analysis);
  logger.info(`Added successful pattern: ${pattern.goal}`);
}

// ============================================================================
// User Metrics (METRICS.md)
// ============================================================================

/**
 * Check if METRICS.md exists for a project
 */
export function hasUserMetrics(projectRoot: string): boolean {
  return existsSync(join(projectRoot, METRICS_FILE));
}

/**
 * Load user-defined metrics from METRICS.md
 */
export function loadUserMetrics(projectRoot: string): UserMetric[] {
  const filePath = join(projectRoot, METRICS_FILE);

  if (!existsSync(filePath)) {
    return [];
  }

  try {
    const content = readFileSync(filePath, 'utf-8');
    return parseMetricsMarkdown(content);
  } catch (error) {
    logger.warn(`Failed to load METRICS.md: ${error instanceof Error ? error.message : error}`);
    return [];
  }
}

/**
 * Create default METRICS.md file
 */
export function createDefaultMetrics(projectRoot: string): void {
  const filePath = join(projectRoot, METRICS_FILE);
  const dir = dirname(filePath);

  // Ensure directory exists
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  // Don't overwrite existing file
  if (existsSync(filePath)) {
    logger.debug('METRICS.md already exists, skipping creation');
    return;
  }

  writeFileSync(filePath, DEFAULT_METRICS_TEMPLATE, 'utf-8');
  logger.info(`Created default ${METRICS_FILE}`);
}

/**
 * Format user metrics for LLM prompts
 */
export function formatUserMetricsForPrompt(metrics: UserMetric[]): string {
  if (metrics.length === 0) {
    return '';
  }

  const lines: string[] = ['## User-Defined Success Metrics', ''];

  const required = metrics.filter((m) => m.priority === 'required');
  const recommended = metrics.filter((m) => m.priority === 'recommended');

  if (required.length > 0) {
    lines.push('### Required (MUST pass):');
    for (const metric of required) {
      lines.push(`- ${metric.description}`);
    }
    lines.push('');
  }

  if (recommended.length > 0) {
    lines.push('### Recommended (bonus points):');
    for (const metric of recommended) {
      lines.push(`- ${metric.description}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Parse METRICS.md into UserMetric array
 */
function parseMetricsMarkdown(content: string): UserMetric[] {
  const metrics: UserMetric[] = [];
  const lines = content.split('\n');

  let currentPriority: 'required' | 'recommended' = 'required';
  let currentCategory: UserMetric['category'] = 'custom';

  for (const line of lines) {
    const trimmed = line.trim();

    // Detect section headers
    if (trimmed.toLowerCase().includes('required metric')) {
      currentPriority = 'required';
    } else if (trimmed.toLowerCase().includes('recommended metric')) {
      currentPriority = 'recommended';
    }

    // Detect category headers
    if (trimmed.toLowerCase().includes('build') || trimmed.toLowerCase().includes('type safety')) {
      currentCategory = 'build';
    } else if (trimmed.toLowerCase().includes('test')) {
      currentCategory = 'tests';
    } else if (trimmed.toLowerCase().includes('quality') || trimmed.toLowerCase().includes('lint')) {
      currentCategory = 'quality';
    } else if (trimmed.toLowerCase().includes('performance')) {
      currentCategory = 'performance';
    } else if (trimmed.toLowerCase().includes('custom') || trimmed.toLowerCase().includes('security') || trimmed.toLowerCase().includes('accessibility')) {
      currentCategory = 'custom';
    }

    // Parse checkbox items as metrics
    const checkboxMatch = trimmed.match(/^-\s*\[[ x]\]\s*(.+)$/i);
    if (checkboxMatch) {
      const description = checkboxMatch[1].trim();
      // Skip if it's a comment placeholder
      if (!description.startsWith('<!--') && description.length > 0) {
        metrics.push({
          description,
          priority: currentPriority,
          category: currentCategory,
        });
      }
    }
  }

  return metrics;
}

/**
 * Format analysis as context for LLM prompts
 */
export function formatForPrompt(
  analysis: CodebaseAnalysis,
  sections?: Array<'llm' | 'framework' | 'routing' | 'imports' | 'components' | 'database' | 'styling' | 'testing' | 'keyFiles' | 'patterns'>
): string {
  const allSections = sections || ['llm', 'framework', 'routing', 'imports', 'components', 'database', 'styling', 'testing', 'keyFiles', 'patterns'];
  const lines: string[] = ['# Codebase Context', ''];

  // Include LLM analysis first (most valuable)
  if (allSections.includes('llm') && analysis.llmAnalysis) {
    lines.push('## Project Overview');
    lines.push(analysis.llmAnalysis.summary);
    lines.push('');

    lines.push('## Architecture');
    lines.push(analysis.llmAnalysis.architecture);
    lines.push('');

    if (analysis.llmAnalysis.dataModel) {
      lines.push('## Data Model');
      lines.push(analysis.llmAnalysis.dataModel);
      lines.push('');
    }

    if (analysis.llmAnalysis.featurePatterns) {
      lines.push('## How to Add Features');
      lines.push(analysis.llmAnalysis.featurePatterns);
      lines.push('');
    }

    if (analysis.llmAnalysis.importantNotes && analysis.llmAnalysis.importantNotes.length > 0) {
      lines.push('## Important Notes');
      for (const note of analysis.llmAnalysis.importantNotes) {
        lines.push(`- ${note}`);
      }
      lines.push('');
    }
  }

  if (allSections.includes('framework')) {
    lines.push('## Framework & Stack');
    lines.push(`- **Framework**: ${analysis.framework.name}${analysis.framework.version ? ` v${analysis.framework.version}` : ''}`);
    lines.push(`- **Type**: ${analysis.framework.type}`);
    lines.push(`- **Language**: ${analysis.language.primary}${analysis.language.strictMode ? ' (strict mode)' : ''}`);
    if (analysis.framework.buildTool) {
      lines.push(`- **Build Tool**: ${analysis.framework.buildTool}`);
    }
    lines.push(`- **Package Manager**: ${analysis.framework.packageManager}`);
    lines.push('');
  }

  if (allSections.includes('routing') && analysis.routing.type !== 'unknown') {
    lines.push('## Routing');
    lines.push(`- **Type**: ${analysis.routing.type}`);
    if (analysis.routing.routesDir) {
      lines.push(`- **Routes Directory**: ${analysis.routing.routesDir}`);
    }
    if (analysis.routing.conventions.length > 0) {
      lines.push('- **Conventions**:');
      for (const conv of analysis.routing.conventions.slice(0, 5)) {
        lines.push(`  - \`${conv.pattern}\`: ${conv.description}`);
      }
    }
    if (analysis.routing.examples.length > 0) {
      lines.push('- **Examples**:');
      for (const ex of analysis.routing.examples.slice(0, 5)) {
        lines.push(`  - \`${ex.file}\` → \`${ex.url}\``);
      }
    }
    lines.push('');
  }

  if (allSections.includes('imports') && analysis.imports.aliases.length > 0) {
    lines.push('## Import Conventions');
    lines.push(`- **Preferred Style**: ${analysis.imports.preferredStyle}`);
    lines.push(`- **Module System**: ${analysis.imports.moduleSystem}`);
    if (analysis.imports.aliases.length > 0) {
      lines.push('- **Path Aliases**:');
      for (const alias of analysis.imports.aliases) {
        lines.push(`  - \`${alias.alias}\` → \`${alias.path}\``);
      }
    }
    if (analysis.imports.examples.length > 0) {
      lines.push('- **Example**:');
      lines.push('```typescript');
      lines.push(analysis.imports.examples[0].code);
      lines.push('```');
    }
    lines.push('');
  }

  if (allSections.includes('components')) {
    lines.push('## Component Patterns');
    lines.push(`- **Style**: ${analysis.components.style} components`);
    lines.push(`- **Export**: ${analysis.components.exportStyle} exports`);
    lines.push(`- **Naming**: ${analysis.components.namingConvention}`);
    if (analysis.components.propsPattern) {
      lines.push(`- **Props Pattern**: ${analysis.components.propsPattern}`);
    }
    if (analysis.components.stateManagement) {
      lines.push(`- **State Management**: ${analysis.components.stateManagement}`);
    }
    if (analysis.components.examples.length > 0) {
      lines.push('- **Example**:');
      lines.push('```typescript');
      lines.push(analysis.components.examples[0].code);
      lines.push('```');
    }
    lines.push('');
  }

  if (allSections.includes('database') && analysis.database.orm) {
    lines.push('## Database');
    lines.push(`- **ORM**: ${analysis.database.orm}${analysis.database.ormVersion ? ` v${analysis.database.ormVersion}` : ''}`);
    if (analysis.database.schemaLocation) {
      lines.push(`- **Schema Location**: ${analysis.database.schemaLocation}`);
    }
    if (analysis.database.clientLocation) {
      lines.push(`- **Client Location**: ${analysis.database.clientLocation}`);
    }
    if (analysis.database.accessPattern) {
      lines.push(`- **Access Pattern**: ${analysis.database.accessPattern}`);
    }
    if (analysis.database.examples.length > 0) {
      lines.push('- **Example**:');
      lines.push('```typescript');
      lines.push(analysis.database.examples[0].code);
      lines.push('```');
    }
    lines.push('');
  }

  if (allSections.includes('styling') && analysis.styling.approach !== 'none') {
    lines.push('## Styling');
    lines.push(`- **Approach**: ${analysis.styling.approach}`);
    if (analysis.styling.configFile) {
      lines.push(`- **Config**: ${analysis.styling.configFile}`);
    }
    if (analysis.styling.conventions.length > 0) {
      lines.push('- **Conventions**:');
      for (const conv of analysis.styling.conventions.slice(0, 3)) {
        lines.push(`  - ${conv}`);
      }
    }
    lines.push('');
  }

  if (allSections.includes('testing') && analysis.testing.framework) {
    lines.push('## Testing');
    lines.push(`- **Framework**: ${analysis.testing.framework}`);
    if (analysis.testing.e2eFramework) {
      lines.push(`- **E2E**: ${analysis.testing.e2eFramework}`);
    }
    if (analysis.testing.testDir) {
      lines.push(`- **Test Directory**: ${analysis.testing.testDir}`);
    }
    if (analysis.testing.conventions.length > 0) {
      lines.push('- **Conventions**:');
      for (const conv of analysis.testing.conventions.slice(0, 3)) {
        lines.push(`  - ${conv}`);
      }
    }
    lines.push('');
  }

  if (allSections.includes('keyFiles') && analysis.keyFiles.length > 0) {
    lines.push('## Key Files');
    const criticalFiles = analysis.keyFiles.filter((f) => f.importance === 'critical');
    const importantFiles = analysis.keyFiles.filter((f) => f.importance === 'important');

    if (criticalFiles.length > 0) {
      for (const file of criticalFiles) {
        lines.push(`- \`${file.path}\`: ${file.purpose}`);
      }
    }
    if (importantFiles.length > 0) {
      for (const file of importantFiles.slice(0, 5)) {
        lines.push(`- \`${file.path}\`: ${file.purpose}`);
      }
    }
    lines.push('');
  }

  if (allSections.includes('patterns') && analysis.successfulPatterns.length > 0) {
    lines.push('## Successful Patterns (from previous experiments)');
    for (const pattern of analysis.successfulPatterns.slice(-5)) {
      lines.push(`- **${pattern.goal}**: ${pattern.approach}`);
      if (pattern.notes) {
        lines.push(`  - Note: ${pattern.notes}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Format analysis as full CODEBASE.md content
 */
function formatCodebaseMarkdown(analysis: CodebaseAnalysis): string {
  const lines: string[] = [];

  lines.push('# Codebase Analysis');
  lines.push('');
  lines.push(`Generated: ${analysis.generatedAt}`);
  lines.push(`Last Updated: ${analysis.updatedAt}`);
  lines.push('');

  // LLM Deep Analysis (most important - put at top)
  if (analysis.llmAnalysis) {
    lines.push('## Summary');
    lines.push('');
    lines.push(analysis.llmAnalysis.summary);
    lines.push('');

    lines.push('## Architecture');
    lines.push('');
    lines.push(analysis.llmAnalysis.architecture);
    lines.push('');

    if (analysis.llmAnalysis.dataModel) {
      lines.push('## Data Model');
      lines.push('');
      lines.push(analysis.llmAnalysis.dataModel);
      lines.push('');
    }

    if (analysis.llmAnalysis.apiPatterns) {
      lines.push('## API Patterns');
      lines.push('');
      lines.push(analysis.llmAnalysis.apiPatterns);
      lines.push('');
    }

    if (analysis.llmAnalysis.authPatterns) {
      lines.push('## Authentication & Authorization');
      lines.push('');
      lines.push(analysis.llmAnalysis.authPatterns);
      lines.push('');
    }

    if (analysis.llmAnalysis.businessLogic) {
      lines.push('## Business Logic');
      lines.push('');
      lines.push(analysis.llmAnalysis.businessLogic);
      lines.push('');
    }

    if (analysis.llmAnalysis.featurePatterns) {
      lines.push('## Adding New Features');
      lines.push('');
      lines.push(analysis.llmAnalysis.featurePatterns);
      lines.push('');
    }

    if (analysis.llmAnalysis.importantNotes && analysis.llmAnalysis.importantNotes.length > 0) {
      lines.push('## Important Notes');
      lines.push('');
      for (const note of analysis.llmAnalysis.importantNotes) {
        lines.push(`- ${note}`);
      }
      lines.push('');
    }

    if (analysis.llmAnalysis.filesAnalyzed.length > 0) {
      lines.push('<details>');
      lines.push('<summary>Files Analyzed by LLM</summary>');
      lines.push('');
      for (const file of analysis.llmAnalysis.filesAnalyzed) {
        lines.push(`- \`${file}\``);
      }
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }

    lines.push('---');
    lines.push('');
    lines.push('# Technical Details');
    lines.push('');
    lines.push('*The following sections contain programmatically detected information.*');
    lines.push('');
  }

  // Framework & Stack
  lines.push('## Framework & Stack');
  lines.push('');
  lines.push('| Category | Value |');
  lines.push('|----------|-------|');
  lines.push(`| Framework | ${analysis.framework.name}${analysis.framework.version ? ` ${analysis.framework.version}` : ''} |`);
  lines.push(`| Type | ${analysis.framework.type} |`);
  lines.push(`| Language | ${analysis.language.primary}${analysis.language.version ? ` (ES${analysis.language.version})` : ''} |`);
  if (analysis.framework.buildTool) {
    lines.push(`| Build Tool | ${analysis.framework.buildTool}${analysis.framework.buildToolVersion ? ` ${analysis.framework.buildToolVersion}` : ''} |`);
  }
  lines.push(`| Package Manager | ${analysis.framework.packageManager} |`);
  if (analysis.framework.runtime) {
    lines.push(`| Runtime | ${analysis.framework.runtime}${analysis.framework.runtimeVersion ? ` ${analysis.framework.runtimeVersion}` : ''} |`);
  }
  lines.push('');

  // Project Structure
  lines.push('## Project Structure');
  lines.push('');
  if (analysis.structure.description) {
    lines.push(analysis.structure.description);
    lines.push('');
  }
  lines.push('```');
  for (const dir of analysis.structure.rootDirs) {
    lines.push(`${dir.path}/  # ${dir.purpose}`);
  }
  lines.push('```');
  lines.push('');

  // Routing
  if (analysis.routing.type !== 'unknown' && analysis.routing.type !== 'none') {
    lines.push('## Routing Conventions');
    lines.push('');
    lines.push(`- **Type**: ${analysis.routing.type}`);
    if (analysis.routing.framework) {
      lines.push(`- **Framework**: ${analysis.routing.framework}`);
    }
    if (analysis.routing.routesDir) {
      lines.push(`- **Routes Directory**: \`${analysis.routing.routesDir}\``);
    }
    lines.push('');

    if (analysis.routing.conventions.length > 0) {
      lines.push('### Conventions');
      lines.push('');
      lines.push('| Pattern | Description | Example |');
      lines.push('|---------|-------------|---------|');
      for (const conv of analysis.routing.conventions) {
        lines.push(`| \`${conv.pattern}\` | ${conv.description} | ${conv.example || '-'} |`);
      }
      lines.push('');
    }

    if (analysis.routing.examples.length > 0) {
      lines.push('### Route Examples');
      lines.push('');
      lines.push('| File | URL |');
      lines.push('|------|-----|');
      for (const ex of analysis.routing.examples) {
        lines.push(`| \`${ex.file}\` | \`${ex.url}\` |`);
      }
      lines.push('');
    }
  }

  // Import Conventions
  lines.push('## Import Conventions');
  lines.push('');
  lines.push(`- **Preferred Style**: ${analysis.imports.preferredStyle}`);
  lines.push(`- **Module System**: ${analysis.imports.moduleSystem}`);
  lines.push('');

  if (analysis.imports.aliases.length > 0) {
    lines.push('### Path Aliases');
    lines.push('');
    lines.push('```json');
    lines.push('{');
    lines.push('  "paths": {');
    for (const alias of analysis.imports.aliases) {
      lines.push(`    "${alias.alias}*": ["${alias.path}*"]`);
    }
    lines.push('  }');
    lines.push('}');
    lines.push('```');
    lines.push('');
  }

  if (analysis.imports.examples.length > 0) {
    lines.push('### Import Examples');
    lines.push('');
    lines.push('```typescript');
    for (const ex of analysis.imports.examples) {
      lines.push(`// ${ex.description}`);
      lines.push(ex.code);
    }
    lines.push('```');
    lines.push('');
  }

  // Component Patterns
  lines.push('## Component Patterns');
  lines.push('');
  lines.push(`- **Function Style**: ${analysis.components.style}`);
  lines.push(`- **Export Style**: ${analysis.components.exportStyle}`);
  lines.push(`- **Component Naming**: ${analysis.components.namingConvention}`);
  lines.push(`- **File Naming**: ${analysis.components.fileNaming}`);
  if (analysis.components.propsPattern) {
    lines.push(`- **Props Pattern**: ${analysis.components.propsPattern}`);
  }
  if (analysis.components.stateManagement) {
    lines.push(`- **State Management**: ${analysis.components.stateManagement}`);
  }
  lines.push('');

  if (analysis.components.examples.length > 0) {
    lines.push('### Component Example');
    lines.push('');
    lines.push('```typescript');
    lines.push(analysis.components.examples[0].code);
    lines.push('```');
    lines.push('');
  }

  // Database Patterns
  if (analysis.database.orm) {
    lines.push('## Database Patterns');
    lines.push('');
    lines.push(`- **ORM**: ${analysis.database.orm}${analysis.database.ormVersion ? ` v${analysis.database.ormVersion}` : ''}`);
    if (analysis.database.schemaLocation) {
      lines.push(`- **Schema Location**: \`${analysis.database.schemaLocation}\``);
    }
    if (analysis.database.clientLocation) {
      lines.push(`- **Client Location**: \`${analysis.database.clientLocation}\``);
    }
    if (analysis.database.migrationPattern) {
      lines.push(`- **Migrations**: ${analysis.database.migrationPattern}`);
    }
    if (analysis.database.accessPattern) {
      lines.push(`- **Access Pattern**: ${analysis.database.accessPattern}`);
    }
    lines.push('');

    if (analysis.database.examples.length > 0) {
      lines.push('### Database Example');
      lines.push('');
      lines.push('```typescript');
      for (const ex of analysis.database.examples) {
        lines.push(`// ${ex.description}`);
        lines.push(ex.code);
      }
      lines.push('```');
      lines.push('');
    }
  }

  // Styling
  if (analysis.styling.approach !== 'none') {
    lines.push('## Styling');
    lines.push('');
    lines.push(`- **Approach**: ${analysis.styling.approach}`);
    if (analysis.styling.framework) {
      lines.push(`- **Framework**: ${analysis.styling.framework}`);
    }
    if (analysis.styling.configFile) {
      lines.push(`- **Config File**: \`${analysis.styling.configFile}\``);
    }
    lines.push('');

    if (analysis.styling.conventions.length > 0) {
      lines.push('### Styling Conventions');
      lines.push('');
      for (const conv of analysis.styling.conventions) {
        lines.push(`- ${conv}`);
      }
      lines.push('');
    }

    if (analysis.styling.examples.length > 0) {
      lines.push('### Styling Examples');
      lines.push('');
      lines.push('```typescript');
      for (const ex of analysis.styling.examples) {
        lines.push(`// ${ex.description}`);
        lines.push(ex.code);
      }
      lines.push('```');
      lines.push('');
    }
  }

  // Testing
  if (analysis.testing.framework) {
    lines.push('## Testing');
    lines.push('');
    lines.push(`- **Framework**: ${analysis.testing.framework}${analysis.testing.frameworkVersion ? ` v${analysis.testing.frameworkVersion}` : ''}`);
    if (analysis.testing.e2eFramework) {
      lines.push(`- **E2E Framework**: ${analysis.testing.e2eFramework}`);
    }
    if (analysis.testing.testDir) {
      lines.push(`- **Test Directory**: \`${analysis.testing.testDir}\``);
    }
    if (analysis.testing.testFilePattern) {
      lines.push(`- **File Pattern**: ${analysis.testing.testFilePattern}`);
    }
    lines.push('');

    if (analysis.testing.conventions.length > 0) {
      lines.push('### Testing Conventions');
      lines.push('');
      for (const conv of analysis.testing.conventions) {
        lines.push(`- ${conv}`);
      }
      lines.push('');
    }

    if (analysis.testing.examples.length > 0) {
      lines.push('### Test Example');
      lines.push('');
      lines.push('```typescript');
      lines.push(analysis.testing.examples[0].code);
      lines.push('```');
      lines.push('');
    }
  }

  // Key Files
  if (analysis.keyFiles.length > 0) {
    lines.push('## Key Files Reference');
    lines.push('');
    lines.push('| Purpose | File |');
    lines.push('|---------|------|');
    for (const file of analysis.keyFiles) {
      lines.push(`| ${file.purpose} | \`${file.path}\` |`);
    }
    lines.push('');
  }

  // Successful Patterns
  lines.push('## Successful Patterns');
  lines.push('');
  lines.push('*Updated automatically after successful ASEF experiments*');
  lines.push('');

  if (analysis.successfulPatterns.length > 0) {
    for (const pattern of analysis.successfulPatterns) {
      lines.push(`### ${pattern.goal}`);
      lines.push('');
      lines.push(`- **Date**: ${pattern.timestamp}`);
      lines.push(`- **Approach**: ${pattern.approach}`);
      if (pattern.filesChanged.length > 0) {
        lines.push(`- **Files Changed**: ${pattern.filesChanged.slice(0, 5).map((f) => `\`${f}\``).join(', ')}`);
      }
      if (pattern.notes) {
        lines.push(`- **Notes**: ${pattern.notes}`);
      }
      lines.push('');
    }
  } else {
    lines.push('<!-- ASEF will append successful patterns here -->');
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Parse CODEBASE.md back into CodebaseAnalysis
 * This is a simplified parser that extracts key information
 */
function parseCodebaseMarkdown(content: string): CodebaseAnalysis {
  // This is a simplified parser - in a real implementation,
  // you might want to use a proper markdown parser
  const analysis: CodebaseAnalysis = {
    generatedAt: extractField(content, 'Generated:') || new Date().toISOString(),
    updatedAt: extractField(content, 'Last Updated:') || new Date().toISOString(),
    framework: {
      name: extractTableField(content, 'Framework') || 'Unknown',
      type: extractTableField(content, 'Type') as any || 'unknown',
      packageManager: extractTableField(content, 'Package Manager') as any || 'npm',
    },
    language: {
      primary: 'typescript',
    },
    structure: {
      rootDirs: [],
      entryPoints: [],
    },
    routing: {
      type: 'unknown',
      conventions: [],
      examples: [],
    },
    imports: {
      aliases: [],
      preferredStyle: 'mixed',
      examples: [],
      moduleSystem: 'esm',
    },
    components: {
      style: 'function',
      exportStyle: 'default',
      namingConvention: 'PascalCase',
      fileNaming: 'PascalCase',
      examples: [],
    },
    database: {
      examples: [],
    },
    styling: {
      approach: 'none',
      conventions: [],
      examples: [],
    },
    testing: {
      conventions: [],
      examples: [],
    },
    keyFiles: [],
    successfulPatterns: [],
  };

  // Extract successful patterns
  const patternMatches = content.matchAll(/### ([^\n]+)\n\n- \*\*Date\*\*: ([^\n]+)\n- \*\*Approach\*\*: ([^\n]+)/g);
  for (const match of patternMatches) {
    analysis.successfulPatterns.push({
      timestamp: match[2],
      goal: match[1],
      approach: match[3],
      filesChanged: [],
    });
  }

  return analysis;
}

/**
 * Extract a simple field value from markdown
 */
function extractField(content: string, field: string): string | undefined {
  const regex = new RegExp(`${field}\\s*(.+?)(?:\\n|$)`);
  const match = content.match(regex);
  return match?.[1]?.trim();
}

/**
 * Extract a value from a markdown table
 */
function extractTableField(content: string, field: string): string | undefined {
  const regex = new RegExp(`\\|\\s*${field}\\s*\\|\\s*([^|]+)\\s*\\|`);
  const match = content.match(regex);
  return match?.[1]?.trim();
}
