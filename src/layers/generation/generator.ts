/**
 * Code Generator
 * Uses LLM to generate code changes based on goals
 */

import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative, extname } from 'node:path';
import { glob } from 'glob';
import type { LLMClient } from '../../llm/types.js';
import type { FileChange } from '../../core/types.js';
import { componentLogger, type Logger } from '../../core/logger.js';
import type { Goal } from '../goal/types.js';
import type {
  GenerationRequest,
  GenerationResult,
  GenerationContext,
  FileWithContent,
  GenerationConstraints,
} from './types.js';
import {
  type ExperimentFeedback,
  type LearningContext,
  buildLearningContext,
  formatLearningContext,
} from './feedback.js';
import { loadCodebaseMemory, formatForPrompt, type CodebaseAnalysis } from '../analysis/index.js';

const SYSTEM_PROMPT = `You are an expert software engineer tasked with implementing code changes.
You write clean, maintainable, well-tested code following best practices.

IMPORTANT RULES:
1. Make minimal, focused changes - only modify what's necessary
2. Preserve existing code style and patterns
3. Don't break existing functionality
4. Add or update tests when appropriate
5. Use clear, descriptive names
6. Add comments only where logic is complex

LEARNING FROM FAILURES:
- If previous attempts are shown, CAREFULLY analyze what went wrong
- DO NOT repeat approaches that already failed
- Address specific errors from previous attempts
- Try a DIFFERENT strategy if the same approach keeps failing
- Fix root causes, not just symptoms`;

const FIX_SYSTEM_PROMPT = `You are an expert software engineer tasked with FIXING BUILD ERRORS.

Your code did not compile. You MUST fix the build errors shown below.

CRITICAL INSTRUCTIONS:
1. Focus ONLY on fixing the build errors - do not add new features
2. Read the error messages carefully - they tell you exactly what's wrong
3. Common issues: missing imports, type errors, syntax errors, undefined variables
4. Make the MINIMUM changes needed to make the code compile
5. Do NOT remove functionality - fix it
6. Do NOT start over - just fix the specific errors

You are in "fix mode" - your only job is to make the build succeed.`;

const GENERATION_PROMPT = `## Goal
{{goalSummary}}

## Detailed Description
{{goalDescription}}

## Success Criteria
{{successCriteria}}

{{codebaseContext}}

{{learningContext}}

## Relevant Files
{{relevantFiles}}

## Instructions
Analyze the goal and relevant files, then generate the necessary code changes.

IMPORTANT: Use this EXACT format for your response:

---ANALYSIS---
Brief analysis of what needs to be done

---CHANGES---

===FILE: relative/path/to/file.ts
===TYPE: create
===EXPLANATION: why this change is needed
\`\`\`typescript
// Full file content here
export function example() {
  return "hello";
}
\`\`\`

===FILE: another/file.ts
===TYPE: modify
===EXPLANATION: why this change is needed
\`\`\`typescript
// Complete modified file content
\`\`\`

---END---

RULES:
1. Use ===FILE: to start each file change
2. Use ===TYPE: with create, modify, or delete
3. Put the COMPLETE file content in the code block
4. Only include files that actually need changes
5. For "modify" type, provide the COMPLETE new file content, not just the diff`;

const FIX_PROMPT = `## BUILD ERRORS - MUST FIX

Your previous code changes caused build errors. You MUST fix them.

### Build Error Output:
\`\`\`
{{buildError}}
\`\`\`

### Fix Iteration: {{fixIteration}}

{{previousChanges}}

## Original Goal (for reference)
{{goalSummary}}

## Instructions
1. CAREFULLY read the error messages above
2. Identify the ROOT CAUSE of each error
3. Fix ONLY what's broken - don't rewrite everything
4. Common fixes:
   - Missing import? Add the import statement
   - Type error? Fix the type or add proper typing
   - Undefined variable? Define it or fix the reference
   - Syntax error? Fix the syntax

IMPORTANT: Use this EXACT format for your response:

---ANALYSIS---
Analyze each error and explain what's wrong and how you'll fix it

---CHANGES---

===FILE: relative/path/to/file.ts
===TYPE: modify
===EXPLANATION: what you're fixing
\`\`\`typescript
// Complete fixed file content
\`\`\`

---END---

Remember: Your ONLY job is to make the build succeed. Do not add new features.`;

export interface CodeGeneratorOptions {
  logger?: Logger;
  maxContextFiles?: number;
  maxFileSize?: number;
}

export class CodeGenerator {
  private readonly llm: LLMClient;
  private readonly logger: Logger;
  private readonly maxContextFiles: number;
  private readonly maxFileSize: number;

  constructor(llm: LLMClient, options: CodeGeneratorOptions = {}) {
    this.llm = llm;
    this.logger = options.logger ?? componentLogger('code-generator');
    this.maxContextFiles = options.maxContextFiles ?? 20;
    this.maxFileSize = options.maxFileSize ?? 50000; // 50KB
  }

  /**
   * Generate code changes for a goal
   */
  async generate(request: GenerationRequest): Promise<GenerationResult> {
    const isFixAttempt = request.context.isFixAttempt ?? false;
    const fixIteration = request.context.fixIteration ?? 1;

    this.logger.info(isFixAttempt ? 'Fixing build errors' : 'Generating code changes', {
      goalId: request.goal.id,
      isFixAttempt,
      fixIteration,
    });

    // Build context if not provided
    const context = request.context.relevantFiles.length > 0
      ? request.context
      : await this.buildContext(request.goal, request.projectRoot);

    // Merge the fix context into the full context
    const fullContext: GenerationContext = {
      ...context,
      isFixAttempt,
      fixIteration,
      previousAttempts: request.context.previousAttempts,
    };

    // Build prompt (different for fix mode vs generation mode)
    const prompt = isFixAttempt
      ? this.buildFixPrompt(request.goal, fullContext)
      : this.buildPrompt(request.goal, fullContext);

    // Use different system prompt for fix mode
    const systemPrompt = isFixAttempt ? FIX_SYSTEM_PROMPT : SYSTEM_PROMPT;

    // Call LLM
    const response = await this.llm.ask(prompt, systemPrompt);

    // Parse response
    const parsed = this.parseResponse(response);

    // Validate and filter changes
    const changes = this.validateChanges(
      parsed.changes,
      request.constraints,
      request.projectRoot
    );

    const result: GenerationResult = {
      id: randomUUID(),
      goalId: request.goal.id,
      changes,
      explanation: parsed.explanation || 'No explanation provided',
      confidence: parsed.confidence ?? 0.7,
      suggestedTests: parsed.suggestedTests,
      warnings: parsed.warnings,
    };

    this.logger.info('Generation complete', {
      goalId: request.goal.id,
      changeCount: changes.length,
      confidence: result.confidence,
    });

    return result;
  }

  /**
   * Build context from the project
   */
  async buildContext(goal: Goal, projectRoot: string): Promise<GenerationContext> {
    const relevantFiles: FileWithContent[] = [];

    // Load codebase analysis if available
    const codebaseAnalysis = loadCodebaseMemory(projectRoot) ?? undefined;
    if (codebaseAnalysis) {
      this.logger.info('Loaded codebase analysis', {
        framework: codebaseAnalysis.framework.name,
      });
    }

    // Get files matching target paths
    const patterns = goal.targetPaths?.length
      ? goal.targetPaths
      : ['**/*.ts', '**/*.js', '**/*.tsx', '**/*.jsx'];

    const ignorePatterns = [
      'node_modules/**',
      'dist/**',
      'build/**',
      '.git/**',
      '*.min.js',
      ...(goal.excludePaths || []),
    ];

    try {
      const files = await glob(patterns, {
        cwd: projectRoot,
        ignore: ignorePatterns,
        nodir: true,
      });

      // Sort by relevance (prefer shorter paths, src files)
      const sorted = files.sort((a, b) => {
        const aScore = this.fileRelevanceScore(a, goal);
        const bScore = this.fileRelevanceScore(b, goal);
        return bScore - aScore;
      });

      // Take top files
      for (const file of sorted.slice(0, this.maxContextFiles)) {
        const fullPath = resolve(projectRoot, file);
        if (existsSync(fullPath)) {
          try {
            const content = readFileSync(fullPath, 'utf-8');
            if (content.length <= this.maxFileSize) {
              relevantFiles.push({
                path: file,
                content,
                language: this.detectLanguage(file),
              });
            }
          } catch {
            // Skip files we can't read
          }
        }
      }
    } catch (error) {
      this.logger.warn('Error building context', { error });
    }

    return { relevantFiles, codebaseAnalysis };
  }

  private buildPrompt(goal: Goal, context: GenerationContext): string {
    const successCriteria = goal.successCriteria
      .map((c) => `- ${c.description}`)
      .join('\n');

    const relevantFiles = context.relevantFiles
      .map((f) => `### ${f.path}\n\`\`\`${f.language || ''}\n${f.content}\n\`\`\``)
      .join('\n\n');

    // Build learning context from previous attempts (within same generation)
    let learningContextStr = '';
    if (context.previousAttempts && context.previousAttempts.length > 0) {
      const learningContext = buildLearningContext(context.previousAttempts);
      learningContextStr = formatLearningContext(learningContext);
      this.logger.info('Including learning context from previous attempts', {
        attemptCount: context.previousAttempts.length,
      });
    }

    // Add cross-experiment context (from previous generations)
    if (context.crossExperimentContext) {
      learningContextStr = context.crossExperimentContext + '\n\n' + learningContextStr;
      this.logger.info('Including cross-experiment context from previous generations');
    }

    // Build codebase context if available
    let codebaseContextStr = '';
    if (context.codebaseAnalysis) {
      codebaseContextStr = formatForPrompt(context.codebaseAnalysis, [
        'framework',
        'routing',
        'imports',
        'components',
        'database',
        'styling',
      ]);
      this.logger.info('Including codebase context in prompt');
    }

    return GENERATION_PROMPT
      .replace('{{goalSummary}}', goal.summary)
      .replace('{{goalDescription}}', goal.description)
      .replace('{{successCriteria}}', successCriteria || 'No specific criteria')
      .replace('{{codebaseContext}}', codebaseContextStr)
      .replace('{{learningContext}}', learningContextStr)
      .replace('{{relevantFiles}}', relevantFiles || 'No files provided');
  }

  /**
   * Build a fix-focused prompt for resolving build errors
   */
  private buildFixPrompt(goal: Goal, context: GenerationContext): string {
    // Find the most recent build error from previous attempts
    let buildError = 'Unknown build error';
    let previousChanges = '';

    if (context.previousAttempts && context.previousAttempts.length > 0) {
      // Get the most recent attempt with a build error
      for (let i = context.previousAttempts.length - 1; i >= 0; i--) {
        const attempt = context.previousAttempts[i];
        if (attempt.buildError) {
          buildError = attempt.buildError;
          break;
        }
      }

      // Show what changes were made in the last attempt
      const lastAttempt = context.previousAttempts[context.previousAttempts.length - 1];
      if (lastAttempt && lastAttempt.changes.length > 0) {
        previousChanges = '### Previous Changes That Caused the Error:\n\n';
        for (const change of lastAttempt.changes.slice(0, 5)) {
          previousChanges += `**${change.path}** (${change.type})\n`;
          if (change.content) {
            // Show first 100 lines of each file
            const lines = change.content.split('\n').slice(0, 100);
            previousChanges += '```\n' + lines.join('\n');
            if (change.content.split('\n').length > 100) {
              previousChanges += '\n... (truncated)';
            }
            previousChanges += '\n```\n\n';
          }
        }
      }
    }

    // Also include relevant files that might need to be referenced
    let relevantFilesStr = '';
    if (context.relevantFiles.length > 0) {
      relevantFilesStr = '\n\n## Related Files (for reference)\n\n';
      for (const file of context.relevantFiles.slice(0, 5)) {
        relevantFilesStr += `### ${file.path}\n\`\`\`${file.language || ''}\n${file.content}\n\`\`\`\n\n`;
      }
    }

    return FIX_PROMPT
      .replace('{{buildError}}', buildError)
      .replace('{{fixIteration}}', String(context.fixIteration ?? 1))
      .replace('{{previousChanges}}', previousChanges + relevantFilesStr)
      .replace('{{goalSummary}}', goal.summary);
  }

  private parseResponse(response: string): ParsedGenerationResponse {
    // First try: parse using our new marker-based format
    try {
      const result = this.parseMarkerFormat(response);
      if (result.changes.length > 0) {
        this.logger.info('Parsed response using marker format', { changeCount: result.changes.length });
        return result;
      }
    } catch (e) {
      this.logger.debug('Marker format parsing failed', { error: String(e) });
    }

    // Second try: parse as JSON (legacy format)
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]) as ParsedGenerationResponse;
      } catch (e) {
        this.logger.debug('JSON parse failed', { error: String(e) });
      }

      // Try repairing JSON
      try {
        const repaired = this.repairJson(jsonMatch[0]);
        return JSON.parse(repaired) as ParsedGenerationResponse;
      } catch (e) {
        this.logger.debug('Repaired JSON parse failed', { error: String(e) });
      }
    }

    // Third try: extract from markdown code blocks
    try {
      return this.extractFromCodeBlocks(response);
    } catch (e) {
      this.logger.debug('Code block extraction failed', { error: String(e) });
    }

    this.logger.error('All parse attempts failed', {
      responsePreview: response.slice(0, 500),
    });
    throw new Error('Failed to parse generation response after all attempts');
  }

  private parseMarkerFormat(response: string): ParsedGenerationResponse {
    const changes: ParsedChange[] = [];

    // Extract analysis
    const analysisMatch = response.match(/---ANALYSIS---\s*([\s\S]*?)(?=---CHANGES---|$)/);
    const analysis = analysisMatch ? analysisMatch[1].trim() : '';

    // Extract file changes using markers
    const filePattern = /===FILE:\s*([^\n]+)\s*\n===TYPE:\s*(\w+)\s*\n(?:===EXPLANATION:\s*([^\n]*)\s*\n)?```[\w]*\s*\n([\s\S]*?)```/g;
    let match;

    while ((match = filePattern.exec(response)) !== null) {
      const path = match[1].trim();
      const type = match[2].trim().toLowerCase();
      const explanation = match[3]?.trim() || '';
      const content = match[4];

      if (path && ['create', 'modify', 'delete'].includes(type)) {
        changes.push({
          path,
          type,
          content: type === 'delete' ? undefined : content,
          explanation,
        });
      }
    }

    return {
      analysis,
      changes,
      explanation: analysis,
      confidence: 0.8,
    };
  }

  private repairJson(json: string): string {
    let repaired = json;

    // Remove trailing commas before closing brackets
    repaired = repaired.replace(/,(\s*[}\]])/g, '$1');

    // Fix missing commas between properties
    repaired = repaired.replace(/}(\s*){/g, '}, {');

    return repaired;
  }

  private extractFromCodeBlocks(response: string): ParsedGenerationResponse {
    const changes: ParsedChange[] = [];

    // Try various patterns for file+code block combinations
    const patterns = [
      // ### path/to/file.ts\n```...\n```
      /###\s*([^\n]+\.(?:ts|tsx|js|jsx|css|json|md))\s*\n```[\w]*\s*\n([\s\S]*?)```/g,
      // **path/to/file.ts**\n```...\n```
      /\*\*([^\n]+\.(?:ts|tsx|js|jsx|css|json|md))\*\*\s*\n```[\w]*\s*\n([\s\S]*?)```/g,
      // `path/to/file.ts`:\n```...\n```
      /`([^\n]+\.(?:ts|tsx|js|jsx|css|json|md))`[:\s]*\n```[\w]*\s*\n([\s\S]*?)```/g,
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(response)) !== null) {
        const path = match[1].trim();
        const content = match[2];

        if (path && content && !changes.some(c => c.path === path)) {
          changes.push({
            path,
            type: 'create',
            content,
          });
        }
      }
    }

    if (changes.length === 0) {
      throw new Error('Could not extract any changes from response');
    }

    this.logger.info('Extracted changes from code blocks', { changeCount: changes.length });

    return {
      analysis: 'Extracted from code blocks',
      changes,
      explanation: 'Changes extracted via code block parser',
      confidence: 0.6,
    };
  }

  private validateChanges(
    changes: ParsedChange[],
    constraints: GenerationConstraints | undefined,
    projectRoot: string
  ): FileChange[] {
    const validated: FileChange[] = [];
    const maxFiles = constraints?.maxFiles ?? 20;
    const forbiddenPaths = constraints?.forbiddenPaths ?? [];

    for (const change of changes.slice(0, maxFiles)) {
      // Check forbidden paths
      const isForbidden = forbiddenPaths.some((pattern) => {
        if (pattern.includes('*')) {
          const regex = new RegExp(pattern.replace(/\*/g, '.*'));
          return regex.test(change.path);
        }
        return change.path.includes(pattern);
      });

      if (isForbidden) {
        this.logger.warn('Skipping forbidden path', { path: change.path });
        continue;
      }

      // Validate change type
      if (!['create', 'modify', 'delete'].includes(change.type)) {
        continue;
      }

      // For create/modify, content is required
      if ((change.type === 'create' || change.type === 'modify') && !change.content) {
        continue;
      }

      validated.push({
        path: change.path,
        type: change.type as 'create' | 'modify' | 'delete',
        content: change.content,
      });
    }

    return validated;
  }

  private fileRelevanceScore(file: string, goal: Goal): number {
    let score = 0;

    // Prefer source files
    if (file.startsWith('src/')) score += 10;

    // Prefer test files if goal mentions testing
    const goalLower = goal.description.toLowerCase();
    if (goalLower.includes('test') && file.includes('test')) {
      score += 5;
    }

    // Check if goal mentions parts of the filename
    const filename = file.split('/').pop() || '';
    const words = goal.description.toLowerCase().split(/\W+/);
    for (const word of words) {
      if (word.length > 3 && filename.toLowerCase().includes(word)) {
        score += 3;
      }
    }

    // Shorter paths are generally more important
    score -= file.split('/').length;

    return score;
  }

  private detectLanguage(file: string): string {
    const ext = extname(file);
    const langMap: Record<string, string> = {
      '.ts': 'typescript',
      '.tsx': 'typescript',
      '.js': 'javascript',
      '.jsx': 'javascript',
      '.py': 'python',
      '.rs': 'rust',
      '.go': 'go',
      '.java': 'java',
      '.rb': 'ruby',
      '.php': 'php',
      '.css': 'css',
      '.scss': 'scss',
      '.html': 'html',
      '.json': 'json',
      '.yaml': 'yaml',
      '.yml': 'yaml',
      '.md': 'markdown',
    };
    return langMap[ext] || '';
  }
}

// Internal types
interface ParsedChange {
  path: string;
  type: string;
  content?: string;
  explanation?: string;
}

interface ParsedGenerationResponse {
  analysis?: string;
  changes: ParsedChange[];
  explanation?: string;
  confidence?: number;
  suggestedTests?: string[];
  warnings?: string[];
}

/**
 * Factory function
 */
export function createCodeGenerator(
  llm: LLMClient,
  options?: CodeGeneratorOptions
): CodeGenerator {
  return new CodeGenerator(llm, options);
}
