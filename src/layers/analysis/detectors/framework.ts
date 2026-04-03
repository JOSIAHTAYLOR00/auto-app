/**
 * Framework Detector
 * Detects project framework, build tools, and package manager
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FrameworkInfo, DetectionResult } from '../types.js';

interface PackageJson {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
  engines?: { node?: string };
  scripts?: Record<string, string>;
}

const FRAMEWORK_PATTERNS: Array<{
  name: string;
  type: FrameworkInfo['type'];
  deps: string[];
  devDeps?: string[];
}> = [
  // Full-stack frameworks
  { name: 'Remix', type: 'fullstack', deps: ['@remix-run/react', '@remix-run/node'] },
  { name: 'Next.js', type: 'fullstack', deps: ['next'] },
  { name: 'Nuxt', type: 'fullstack', deps: ['nuxt'] },
  { name: 'SvelteKit', type: 'fullstack', deps: ['@sveltejs/kit'] },
  { name: 'Astro', type: 'fullstack', deps: ['astro'] },

  // Frontend frameworks
  { name: 'React', type: 'frontend', deps: ['react', 'react-dom'] },
  { name: 'Vue', type: 'frontend', deps: ['vue'] },
  { name: 'Svelte', type: 'frontend', deps: ['svelte'] },
  { name: 'Angular', type: 'frontend', deps: ['@angular/core'] },
  { name: 'Solid', type: 'frontend', deps: ['solid-js'] },
  { name: 'Preact', type: 'frontend', deps: ['preact'] },

  // Backend frameworks
  { name: 'Express', type: 'backend', deps: ['express'] },
  { name: 'Fastify', type: 'backend', deps: ['fastify'] },
  { name: 'NestJS', type: 'backend', deps: ['@nestjs/core'] },
  { name: 'Hono', type: 'backend', deps: ['hono'] },
  { name: 'Koa', type: 'backend', deps: ['koa'] },
  { name: 'Hapi', type: 'backend', deps: ['@hapi/hapi'] },
];

const BUILD_TOOLS = [
  { name: 'Vite', dep: 'vite' },
  { name: 'Webpack', dep: 'webpack' },
  { name: 'esbuild', dep: 'esbuild' },
  { name: 'Rollup', dep: 'rollup' },
  { name: 'Parcel', dep: 'parcel' },
  { name: 'tsup', dep: 'tsup' },
  { name: 'Turbopack', dep: 'turbopack' },
];

/**
 * Detect framework and build tools from package.json
 */
export async function detectFramework(projectRoot: string): Promise<DetectionResult<FrameworkInfo>> {
  const packageJsonPath = join(projectRoot, 'package.json');

  if (!existsSync(packageJsonPath)) {
    return {
      success: false,
      confidence: 'low',
      error: 'No package.json found',
    };
  }

  try {
    const content = readFileSync(packageJsonPath, 'utf-8');
    const pkg: PackageJson = JSON.parse(content);

    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
    };

    // Detect framework
    let framework: { name: string; type: FrameworkInfo['type']; version?: string } | null = null;

    for (const pattern of FRAMEWORK_PATTERNS) {
      const hasAllDeps = pattern.deps.every((dep) => dep in allDeps);
      if (hasAllDeps) {
        framework = {
          name: pattern.name,
          type: pattern.type,
          version: allDeps[pattern.deps[0]]?.replace(/[\^~]/, ''),
        };
        break;
      }
    }

    // Detect build tool
    let buildTool: { name: string; version?: string } | null = null;
    for (const tool of BUILD_TOOLS) {
      if (tool.dep in allDeps) {
        buildTool = {
          name: tool.name,
          version: allDeps[tool.dep]?.replace(/[\^~]/, ''),
        };
        break;
      }
    }

    // Detect package manager
    let packageManager: FrameworkInfo['packageManager'] = 'npm';
    if (pkg.packageManager) {
      if (pkg.packageManager.startsWith('pnpm')) packageManager = 'pnpm';
      else if (pkg.packageManager.startsWith('yarn')) packageManager = 'yarn';
      else if (pkg.packageManager.startsWith('bun')) packageManager = 'bun';
    } else {
      // Check for lock files
      if (existsSync(join(projectRoot, 'pnpm-lock.yaml'))) packageManager = 'pnpm';
      else if (existsSync(join(projectRoot, 'yarn.lock'))) packageManager = 'yarn';
      else if (existsSync(join(projectRoot, 'bun.lockb'))) packageManager = 'bun';
    }

    // Detect runtime version
    let runtime: string | undefined;
    let runtimeVersion: string | undefined;
    if (pkg.engines?.node) {
      runtime = 'Node.js';
      runtimeVersion = pkg.engines.node;
    }

    const result: FrameworkInfo = {
      name: framework?.name ?? 'Unknown',
      version: framework?.version,
      type: framework?.type ?? 'unknown',
      buildTool: buildTool?.name,
      buildToolVersion: buildTool?.version,
      packageManager,
      runtime,
      runtimeVersion,
    };

    return {
      success: true,
      data: result,
      confidence: framework ? 'high' : 'medium',
      source: 'package.json',
    };
  } catch (error) {
    return {
      success: false,
      confidence: 'low',
      error: `Failed to parse package.json: ${error instanceof Error ? error.message : error}`,
    };
  }
}

/**
 * Get framework-specific context for prompts
 */
export function getFrameworkContext(framework: FrameworkInfo): string {
  const lines: string[] = [];

  lines.push(`Framework: ${framework.name}${framework.version ? ` v${framework.version}` : ''}`);
  lines.push(`Type: ${framework.type}`);

  if (framework.buildTool) {
    lines.push(`Build Tool: ${framework.buildTool}${framework.buildToolVersion ? ` v${framework.buildToolVersion}` : ''}`);
  }

  lines.push(`Package Manager: ${framework.packageManager}`);

  if (framework.runtime) {
    lines.push(`Runtime: ${framework.runtime}${framework.runtimeVersion ? ` ${framework.runtimeVersion}` : ''}`);
  }

  return lines.join('\n');
}
