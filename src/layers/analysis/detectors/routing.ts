/**
 * Routing Detector
 * Detects routing patterns and conventions
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, basename, relative } from 'node:path';
import type { RoutingPatterns, RouteExample, RoutingConvention, DetectionResult, FrameworkInfo } from '../types.js';

interface RouteFile {
  path: string;
  name: string;
  relativePath: string;
}

/**
 * Detect routing patterns based on framework
 */
export async function detectRouting(
  projectRoot: string,
  framework: FrameworkInfo
): Promise<DetectionResult<RoutingPatterns>> {
  // Framework-specific detection
  switch (framework.name) {
    case 'Remix':
      return detectRemixRouting(projectRoot);
    case 'Next.js':
      return detectNextRouting(projectRoot);
    case 'SvelteKit':
      return detectSvelteKitRouting(projectRoot);
    case 'Astro':
      return detectAstroRouting(projectRoot);
    default:
      return detectGenericRouting(projectRoot, framework);
  }
}

/**
 * Detect Remix file-based routing
 */
function detectRemixRouting(projectRoot: string): DetectionResult<RoutingPatterns> {
  const routesDirs = ['app/routes', 'src/routes'];
  let routesDir: string | undefined;

  for (const dir of routesDirs) {
    const fullPath = join(projectRoot, dir);
    if (existsSync(fullPath)) {
      routesDir = dir;
      break;
    }
  }

  if (!routesDir) {
    return {
      success: false,
      confidence: 'low',
      error: 'No Remix routes directory found',
    };
  }

  const routeFiles = scanRouteFiles(join(projectRoot, routesDir), projectRoot);
  const examples = generateRemixRouteExamples(routeFiles, routesDir);

  const conventions: RoutingConvention[] = [
    { pattern: '_index.tsx', description: 'Index route for parent path', example: '_index.tsx → /' },
    { pattern: '$param.tsx', description: 'Dynamic segment', example: 'users.$id.tsx → /users/:id' },
    { pattern: '_layout.tsx', description: 'Layout wrapper for nested routes', example: '_layout.tsx wraps children' },
    { pattern: '_.prefix.tsx', description: 'Pathless layout (no URL segment)', example: '_.auth.tsx groups auth routes' },
    { pattern: 'resource.action.tsx', description: 'Nested route with dot notation', example: 'users.new.tsx → /users/new' },
    { pattern: '($optional).tsx', description: 'Optional segment', example: '($lang).about.tsx → /about or /:lang/about' },
    { pattern: '[...]splat.tsx', description: 'Catch-all/splat route', example: '$.tsx catches all unmatched' },
    { pattern: '.server.ts', description: 'Server-only module (loaders, actions)', example: 'Colocated server code' },
  ];

  return {
    success: true,
    data: {
      type: 'file-based',
      framework: 'Remix',
      routesDir,
      conventions,
      examples,
    },
    confidence: 'high',
    source: routesDir,
  };
}

/**
 * Detect Next.js routing (App Router or Pages Router)
 */
function detectNextRouting(projectRoot: string): DetectionResult<RoutingPatterns> {
  // Check for App Router
  const appDir = existsSync(join(projectRoot, 'app')) ? 'app' :
                 existsSync(join(projectRoot, 'src/app')) ? 'src/app' : null;

  // Check for Pages Router
  const pagesDir = existsSync(join(projectRoot, 'pages')) ? 'pages' :
                   existsSync(join(projectRoot, 'src/pages')) ? 'src/pages' : null;

  if (appDir) {
    const routeFiles = scanRouteFiles(join(projectRoot, appDir), projectRoot);
    const examples = generateNextAppRouteExamples(routeFiles, appDir);

    const conventions: RoutingConvention[] = [
      { pattern: 'page.tsx', description: 'Page component for route', example: 'app/about/page.tsx → /about' },
      { pattern: 'layout.tsx', description: 'Layout wrapper', example: 'app/layout.tsx wraps all pages' },
      { pattern: 'loading.tsx', description: 'Loading UI', example: 'Shown while page loads' },
      { pattern: 'error.tsx', description: 'Error boundary', example: 'Catches errors in segment' },
      { pattern: '[param]', description: 'Dynamic segment', example: '[id]/page.tsx → /:id' },
      { pattern: '[...slug]', description: 'Catch-all segment', example: '[...slug]/page.tsx → /*' },
      { pattern: '(group)', description: 'Route group (no URL)', example: '(marketing)/about → /about' },
      { pattern: '@parallel', description: 'Parallel route slot', example: '@modal for modals' },
    ];

    return {
      success: true,
      data: {
        type: 'file-based',
        framework: 'Next.js App Router',
        routesDir: appDir,
        conventions,
        examples,
      },
      confidence: 'high',
      source: appDir,
    };
  }

  if (pagesDir) {
    const routeFiles = scanRouteFiles(join(projectRoot, pagesDir), projectRoot);
    const examples = generateNextPagesRouteExamples(routeFiles, pagesDir);

    const conventions: RoutingConvention[] = [
      { pattern: 'index.tsx', description: 'Index route', example: 'pages/index.tsx → /' },
      { pattern: '[param].tsx', description: 'Dynamic segment', example: '[id].tsx → /:id' },
      { pattern: '[...slug].tsx', description: 'Catch-all', example: '[...slug].tsx → /*' },
      { pattern: '_app.tsx', description: 'App wrapper', example: 'Wraps all pages' },
      { pattern: '_document.tsx', description: 'Document wrapper', example: 'HTML document structure' },
      { pattern: 'api/', description: 'API routes', example: 'api/users.ts → /api/users' },
    ];

    return {
      success: true,
      data: {
        type: 'file-based',
        framework: 'Next.js Pages Router',
        routesDir: pagesDir,
        conventions,
        examples,
      },
      confidence: 'high',
      source: pagesDir,
    };
  }

  return {
    success: false,
    confidence: 'low',
    error: 'No Next.js routing directory found',
  };
}

/**
 * Detect SvelteKit routing
 */
function detectSvelteKitRouting(projectRoot: string): DetectionResult<RoutingPatterns> {
  const routesDir = existsSync(join(projectRoot, 'src/routes')) ? 'src/routes' : null;

  if (!routesDir) {
    return {
      success: false,
      confidence: 'low',
      error: 'No SvelteKit routes directory found',
    };
  }

  const conventions: RoutingConvention[] = [
    { pattern: '+page.svelte', description: 'Page component', example: 'src/routes/about/+page.svelte → /about' },
    { pattern: '+layout.svelte', description: 'Layout wrapper', example: 'Wraps child routes' },
    { pattern: '+page.server.ts', description: 'Server load function', example: 'Runs on server only' },
    { pattern: '+page.ts', description: 'Universal load', example: 'Runs on client and server' },
    { pattern: '[param]', description: 'Dynamic segment', example: '[id]/+page.svelte → /:id' },
    { pattern: '[...rest]', description: 'Rest parameter', example: '[...path]/+page.svelte → /*' },
    { pattern: '(group)', description: 'Route group', example: '(app)/dashboard → /dashboard' },
  ];

  return {
    success: true,
    data: {
      type: 'file-based',
      framework: 'SvelteKit',
      routesDir,
      conventions,
      examples: [],
    },
    confidence: 'high',
    source: routesDir,
  };
}

/**
 * Detect Astro routing
 */
function detectAstroRouting(projectRoot: string): DetectionResult<RoutingPatterns> {
  const pagesDir = existsSync(join(projectRoot, 'src/pages')) ? 'src/pages' : null;

  if (!pagesDir) {
    return {
      success: false,
      confidence: 'low',
      error: 'No Astro pages directory found',
    };
  }

  const conventions: RoutingConvention[] = [
    { pattern: 'index.astro', description: 'Index page', example: 'src/pages/index.astro → /' },
    { pattern: '[param].astro', description: 'Dynamic route', example: '[id].astro → /:id' },
    { pattern: '[...slug].astro', description: 'Rest parameter', example: '[...slug].astro → /*' },
    { pattern: '.md/.mdx', description: 'Markdown pages', example: 'blog/post.md → /blog/post' },
  ];

  return {
    success: true,
    data: {
      type: 'file-based',
      framework: 'Astro',
      routesDir: pagesDir,
      conventions,
      examples: [],
    },
    confidence: 'high',
    source: pagesDir,
  };
}

/**
 * Generic routing detection for other frameworks
 */
function detectGenericRouting(projectRoot: string, framework: FrameworkInfo): DetectionResult<RoutingPatterns> {
  // Check for common routing patterns
  const possibleDirs = ['src/routes', 'src/pages', 'routes', 'pages', 'app/routes', 'app/pages'];
  let routesDir: string | undefined;

  for (const dir of possibleDirs) {
    if (existsSync(join(projectRoot, dir))) {
      routesDir = dir;
      break;
    }
  }

  if (routesDir) {
    return {
      success: true,
      data: {
        type: 'file-based',
        routesDir,
        conventions: [],
        examples: [],
      },
      confidence: 'medium',
      source: routesDir,
    };
  }

  // Check for router config files
  const configFiles = ['router.ts', 'router.js', 'routes.ts', 'routes.js'];
  for (const file of configFiles) {
    if (existsSync(join(projectRoot, 'src', file))) {
      return {
        success: true,
        data: {
          type: 'config-based',
          conventions: [],
          examples: [],
        },
        confidence: 'medium',
        source: `src/${file}`,
      };
    }
  }

  return {
    success: true,
    data: {
      type: framework.type === 'backend' ? 'code-based' : 'unknown',
      conventions: [],
      examples: [],
    },
    confidence: 'low',
  };
}

/**
 * Scan directory for route files
 */
function scanRouteFiles(dir: string, projectRoot: string, files: RouteFile[] = []): RouteFile[] {
  if (!existsSync(dir)) return files;

  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      scanRouteFiles(fullPath, projectRoot, files);
    } else if (/\.(tsx?|jsx?|svelte|astro|vue|md|mdx)$/.test(entry)) {
      files.push({
        path: fullPath,
        name: entry,
        relativePath: relative(projectRoot, fullPath),
      });
    }
  }

  return files;
}

/**
 * Generate route examples for Remix
 */
function generateRemixRouteExamples(files: RouteFile[], routesDir: string): RouteExample[] {
  const examples: RouteExample[] = [];

  for (const file of files.slice(0, 10)) {
    const routePath = file.relativePath
      .replace(routesDir + '/', '')
      .replace(/\.(tsx?|jsx?)$/, '')
      .replace(/\./g, '/')
      .replace(/_index$/, '')
      .replace(/\$(\w+)/g, ':$1')
      .replace(/^\/?/, '/');

    examples.push({
      file: file.relativePath,
      url: routePath || '/',
      description: basename(file.name, '.tsx'),
    });
  }

  return examples;
}

/**
 * Generate route examples for Next.js App Router
 */
function generateNextAppRouteExamples(files: RouteFile[], appDir: string): RouteExample[] {
  const examples: RouteExample[] = [];

  const pageFiles = files.filter((f) => f.name === 'page.tsx' || f.name === 'page.js');
  for (const file of pageFiles.slice(0, 10)) {
    const routePath = file.relativePath
      .replace(appDir + '/', '')
      .replace(/\/page\.(tsx?|jsx?)$/, '')
      .replace(/\[(\w+)\]/g, ':$1')
      .replace(/\([\w-]+\)\//g, '')
      .replace(/^\/?/, '/');

    examples.push({
      file: file.relativePath,
      url: routePath || '/',
    });
  }

  return examples;
}

/**
 * Generate route examples for Next.js Pages Router
 */
function generateNextPagesRouteExamples(files: RouteFile[], pagesDir: string): RouteExample[] {
  const examples: RouteExample[] = [];

  for (const file of files.slice(0, 10)) {
    if (file.name.startsWith('_')) continue;

    const routePath = file.relativePath
      .replace(pagesDir + '/', '')
      .replace(/\.(tsx?|jsx?)$/, '')
      .replace(/\/index$/, '')
      .replace(/\[(\w+)\]/g, ':$1')
      .replace(/^\/?/, '/');

    examples.push({
      file: file.relativePath,
      url: routePath || '/',
    });
  }

  return examples;
}
