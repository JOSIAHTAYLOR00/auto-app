/**
 * Import Convention Detector
 * Detects import patterns, path aliases, and module system
 */

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import type { ImportConventions, ImportAlias, ImportExample, DetectionResult, FileSample } from '../types.js';

interface TSConfig {
  compilerOptions?: {
    baseUrl?: string;
    paths?: Record<string, string[]>;
    module?: string;
    moduleResolution?: string;
  };
  extends?: string;
}

interface ViteConfig {
  resolve?: {
    alias?: Record<string, string> | Array<{ find: string; replacement: string }>;
  };
}

/**
 * Detect import conventions from config files and code samples
 */
export async function detectImports(
  projectRoot: string,
  fileSamples: FileSample[]
): Promise<DetectionResult<ImportConventions>> {
  const aliases: ImportAlias[] = [];
  const examples: ImportExample[] = [];

  // Detect aliases from tsconfig
  const tsConfigAliases = detectTSConfigAliases(projectRoot);
  aliases.push(...tsConfigAliases);

  // Detect aliases from vite config
  const viteAliases = detectViteAliases(projectRoot);
  aliases.push(...viteAliases);

  // Analyze import patterns from file samples
  const { preferredStyle, moduleSystem, sampleExamples } = analyzeImportPatterns(fileSamples, aliases);
  examples.push(...sampleExamples);

  return {
    success: true,
    data: {
      aliases,
      preferredStyle,
      examples,
      moduleSystem,
    },
    confidence: aliases.length > 0 ? 'high' : 'medium',
    source: aliases.length > 0 ? 'tsconfig.json/vite.config' : 'code analysis',
  };
}

/**
 * Detect path aliases from tsconfig.json
 */
function detectTSConfigAliases(projectRoot: string): ImportAlias[] {
  const aliases: ImportAlias[] = [];
  const tsConfigPaths = ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json'];

  for (const configFile of tsConfigPaths) {
    const configPath = join(projectRoot, configFile);
    if (!existsSync(configPath)) continue;

    try {
      const content = readFileSync(configPath, 'utf-8');
      const config: TSConfig = JSON.parse(content);

      // Handle extends
      let resolvedConfig = config;
      if (config.extends) {
        resolvedConfig = resolveExtendedTSConfig(projectRoot, config);
      }

      const paths = resolvedConfig.compilerOptions?.paths;
      const baseUrl = resolvedConfig.compilerOptions?.baseUrl || '.';

      if (paths) {
        for (const [alias, targets] of Object.entries(paths)) {
          // Convert tsconfig alias pattern to actual path
          // e.g., "~/*" -> ["./app/*"] becomes alias: "~/", path: "./app/"
          const cleanAlias = alias.replace(/\/\*$/, '/');
          const cleanPath = targets[0]?.replace(/\/\*$/, '/') || '';

          // Resolve relative to baseUrl
          const resolvedPath = cleanPath.startsWith('./')
            ? join(baseUrl, cleanPath.slice(2))
            : cleanPath;

          aliases.push({
            alias: cleanAlias,
            path: resolvedPath,
            source: 'tsconfig',
          });
        }
      }

      break; // Use first found config
    } catch {
      // Skip invalid config files
    }
  }

  return aliases;
}

/**
 * Resolve extended tsconfig
 */
function resolveExtendedTSConfig(projectRoot: string, config: TSConfig): TSConfig {
  if (!config.extends) return config;

  try {
    let extendsPath = config.extends;

    // Handle node_modules extends
    if (!extendsPath.startsWith('.') && !extendsPath.startsWith('/')) {
      extendsPath = join(projectRoot, 'node_modules', extendsPath);
    } else {
      extendsPath = join(projectRoot, extendsPath);
    }

    // Add .json extension if missing
    if (!extendsPath.endsWith('.json')) {
      extendsPath += '.json';
    }

    if (existsSync(extendsPath)) {
      const extendedContent = readFileSync(extendsPath, 'utf-8');
      const extendedConfig: TSConfig = JSON.parse(extendedContent);

      // Merge configs (base config values are overridden by extending config)
      return {
        compilerOptions: {
          ...extendedConfig.compilerOptions,
          ...config.compilerOptions,
          paths: {
            ...extendedConfig.compilerOptions?.paths,
            ...config.compilerOptions?.paths,
          },
        },
      };
    }
  } catch {
    // Return original config if extend resolution fails
  }

  return config;
}

/**
 * Detect aliases from vite.config
 */
function detectViteAliases(projectRoot: string): ImportAlias[] {
  const aliases: ImportAlias[] = [];
  const viteConfigPaths = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs'];

  for (const configFile of viteConfigPaths) {
    const configPath = join(projectRoot, configFile);
    if (!existsSync(configPath)) continue;

    try {
      const content = readFileSync(configPath, 'utf-8');

      // Simple regex-based alias detection (can't execute the config)
      // Look for resolve.alias patterns

      // Array format: { find: '~', replacement: '/app' }
      const arrayAliasRegex = /find:\s*['"]([^'"]+)['"].*?replacement:\s*['"]([^'"]+)['"]/g;
      let match;
      while ((match = arrayAliasRegex.exec(content)) !== null) {
        aliases.push({
          alias: match[1] + '/',
          path: match[2].replace(/^\//, '') + '/',
          source: 'vite',
        });
      }

      // Object format: '~': '/app'
      const objectAliasRegex = /['"]([~@][^'"]*)['"]\s*:\s*(?:path\.resolve\([^)]*,\s*)?['"]([^'"]+)['"]/g;
      while ((match = objectAliasRegex.exec(content)) !== null) {
        aliases.push({
          alias: match[1] + '/',
          path: match[2].replace(/^\.\//, '') + '/',
          source: 'vite',
        });
      }

      break;
    } catch {
      // Skip invalid config files
    }
  }

  return aliases;
}

/**
 * Analyze import patterns from code samples
 */
function analyzeImportPatterns(
  fileSamples: FileSample[],
  aliases: ImportAlias[]
): {
  preferredStyle: ImportConventions['preferredStyle'];
  moduleSystem: ImportConventions['moduleSystem'];
  sampleExamples: ImportExample[];
} {
  let relativeCount = 0;
  let absoluteCount = 0;
  let aliasCount = 0;
  let esmCount = 0;
  let cjsCount = 0;

  const importStatements: string[] = [];
  const aliasPatterns = aliases.map((a) => a.alias.replace(/\/$/, ''));

  for (const sample of fileSamples) {
    const content = sample.content;

    // Count ESM imports
    const esmImports = content.match(/^import\s+.*from\s+['"][^'"]+['"]/gm) || [];
    esmCount += esmImports.length;
    importStatements.push(...esmImports.slice(0, 3));

    // Count ESM exports
    const esmExports = content.match(/^export\s+(?:default\s+)?(?:function|class|const|let|var|async)/gm) || [];
    esmCount += esmExports.length;

    // Count CommonJS
    const cjsRequires = content.match(/(?:const|let|var)\s+.*=\s*require\s*\(['"][^'"]+['"]\)/gm) || [];
    cjsCount += cjsRequires.length;

    const cjsExports = content.match(/module\.exports\s*=/gm) || [];
    cjsCount += cjsExports.length;

    // Analyze import paths
    const importPaths = content.match(/(?:from|require\s*\()\s*['"]([^'"]+)['"]/g) || [];
    for (const importPath of importPaths) {
      const pathMatch = importPath.match(/['"]([^'"]+)['"]/);
      if (!pathMatch) continue;

      const path = pathMatch[1];

      if (path.startsWith('./') || path.startsWith('../')) {
        relativeCount++;
      } else if (aliasPatterns.some((alias) => path.startsWith(alias))) {
        aliasCount++;
      } else if (!path.startsWith('.') && !path.includes('/node_modules/')) {
        // Could be absolute or package import
        if (path.includes('/') && !path.startsWith('@')) {
          absoluteCount++;
        }
      }
    }
  }

  // Determine preferred style
  let preferredStyle: ImportConventions['preferredStyle'] = 'mixed';
  const total = relativeCount + absoluteCount + aliasCount;
  if (total > 0) {
    if (aliasCount / total > 0.6) {
      preferredStyle = 'alias';
    } else if (relativeCount / total > 0.6) {
      preferredStyle = 'relative';
    } else if (absoluteCount / total > 0.6) {
      preferredStyle = 'absolute';
    }
  }

  // Determine module system
  let moduleSystem: ImportConventions['moduleSystem'] = 'mixed';
  const moduleTotal = esmCount + cjsCount;
  if (moduleTotal > 0) {
    if (esmCount / moduleTotal > 0.8) {
      moduleSystem = 'esm';
    } else if (cjsCount / moduleTotal > 0.8) {
      moduleSystem = 'commonjs';
    }
  }

  // Generate examples
  const sampleExamples: ImportExample[] = [];

  // Add alias example if found
  if (aliases.length > 0) {
    const mainAlias = aliases[0];
    sampleExamples.push({
      description: `Import using ${mainAlias.alias} alias`,
      code: `import { Component } from "${mainAlias.alias}components/Component";`,
    });
  }

  // Add actual import examples from codebase
  const uniqueImports = [...new Set(importStatements)];
  for (const imp of uniqueImports.slice(0, 3)) {
    sampleExamples.push({
      description: 'Project import pattern',
      code: imp,
    });
  }

  return { preferredStyle, moduleSystem, sampleExamples };
}

/**
 * Get recommended import statement for a given file
 */
export function getRecommendedImport(
  fromFile: string,
  toFile: string,
  conventions: ImportConventions
): string {
  // If aliases are available and preferred, use them
  if (conventions.preferredStyle === 'alias' && conventions.aliases.length > 0) {
    for (const alias of conventions.aliases) {
      if (toFile.startsWith(alias.path)) {
        const aliasPath = toFile.replace(alias.path, alias.alias);
        return aliasPath.replace(/\.(tsx?|jsx?)$/, '');
      }
    }
  }

  // Fall back to relative import
  const fromDir = dirname(fromFile);
  let relativePath = relative(fromDir, toFile);

  // Ensure it starts with ./ or ../
  if (!relativePath.startsWith('.')) {
    relativePath = './' + relativePath;
  }

  // Remove extension
  return relativePath.replace(/\.(tsx?|jsx?)$/, '');
}
