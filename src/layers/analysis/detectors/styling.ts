/**
 * Styling Pattern Detector
 * Detects CSS approach, framework, and conventions
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StylingPatterns, StylingExample, DetectionResult, FileSample } from '../types.js';

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const STYLING_APPROACHES = [
  {
    name: 'tailwind',
    deps: ['tailwindcss'],
    configFiles: ['tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.mjs'],
    codePatterns: [/className\s*=\s*["'][^"']*(?:flex|grid|p-|m-|text-|bg-|w-|h-)/],
  },
  {
    name: 'styled-components',
    deps: ['styled-components'],
    configFiles: [],
    codePatterns: [/styled\.\w+`/, /styled\([^)]+\)`/],
  },
  {
    name: 'emotion',
    deps: ['@emotion/react', '@emotion/styled', '@emotion/css'],
    configFiles: [],
    codePatterns: [/css`/, /@emotion\//, /styled\.\w+`/],
  },
  {
    name: 'css-modules',
    deps: [],
    configFiles: [],
    codePatterns: [/import\s+(?:styles|css)\s+from\s+['"][^'"]+\.module\.(?:css|scss|sass)['"]/],
  },
  {
    name: 'sass',
    deps: ['sass', 'node-sass'],
    configFiles: [],
    codePatterns: [/import\s+['"][^'"]+\.scss['"]/],
  },
  {
    name: 'vanilla-extract',
    deps: ['@vanilla-extract/css'],
    configFiles: [],
    codePatterns: [/\.css\.ts/, /from\s+['"]@vanilla-extract/],
  },
  {
    name: 'panda-css',
    deps: ['@pandacss/dev'],
    configFiles: ['panda.config.ts', 'panda.config.js'],
    codePatterns: [/from\s+['"]styled-system/],
  },
];

/**
 * Detect styling patterns
 */
export async function detectStyling(
  projectRoot: string,
  fileSamples: FileSample[]
): Promise<DetectionResult<StylingPatterns>> {
  const packageJsonPath = join(projectRoot, 'package.json');
  let allDeps: Record<string, string> = {};

  if (existsSync(packageJsonPath)) {
    try {
      const content = readFileSync(packageJsonPath, 'utf-8');
      const pkg: PackageJson = JSON.parse(content);
      allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
      };
    } catch {
      // Ignore parse errors
    }
  }

  // Detect styling approach
  let approach: StylingPatterns['approach'] = 'none';
  let framework: string | undefined;
  let configFile: string | undefined;

  // Check each styling approach
  for (const style of STYLING_APPROACHES) {
    // Check dependencies
    const hasDep = style.deps.some((dep) => dep in allDeps);
    if (hasDep) {
      approach = style.name as StylingPatterns['approach'];
      framework = style.name;

      // Find config file
      for (const config of style.configFiles) {
        if (existsSync(join(projectRoot, config))) {
          configFile = config;
          break;
        }
      }
      break;
    }

    // Check config files
    for (const config of style.configFiles) {
      if (existsSync(join(projectRoot, config))) {
        approach = style.name as StylingPatterns['approach'];
        framework = style.name;
        configFile = config;
        break;
      }
    }
    if (approach !== 'none') break;

    // Check code patterns
    for (const sample of fileSamples) {
      for (const pattern of style.codePatterns) {
        if (pattern.test(sample.content)) {
          approach = style.name as StylingPatterns['approach'];
          framework = style.name;
          break;
        }
      }
      if (approach !== 'none') break;
    }
    if (approach !== 'none') break;
  }

  // If no specific approach found, check for plain CSS
  if (approach === 'none') {
    const hasCSS = fileSamples.some((f) =>
      /import\s+['"][^'"]+\.css['"]/.test(f.content)
    );
    if (hasCSS) {
      approach = 'css';
    }
  }

  // Detect conventions
  const conventions = detectStylingConventions(fileSamples, approach);

  // Extract examples
  const examples = extractStylingExamples(fileSamples, approach);

  return {
    success: true,
    data: {
      approach,
      framework,
      configFile,
      conventions,
      examples,
    },
    confidence: approach !== 'none' ? 'high' : 'low',
    source: configFile || 'code analysis',
  };
}

/**
 * Detect styling conventions from code samples
 */
function detectStylingConventions(
  fileSamples: FileSample[],
  approach: StylingPatterns['approach']
): string[] {
  const conventions: string[] = [];

  if (approach === 'tailwind') {
    // Check for common Tailwind patterns
    let usesArbitrary = false;
    let usesResponsive = false;
    let usesDark = false;
    let usesCustomColors = false;

    for (const sample of fileSamples) {
      const content = sample.content;

      if (/\[\d+px\]|\[#[a-fA-F0-9]+\]/.test(content)) usesArbitrary = true;
      if (/(?:sm|md|lg|xl|2xl):/.test(content)) usesResponsive = true;
      if (/dark:/.test(content)) usesDark = true;
      if (/(?:primary|secondary|accent|brand)-/.test(content)) usesCustomColors = true;
    }

    conventions.push('Utility-first CSS with Tailwind classes');
    if (usesResponsive) conventions.push('Responsive variants (sm:, md:, lg:)');
    if (usesDark) conventions.push('Dark mode variants (dark:)');
    if (usesArbitrary) conventions.push('Arbitrary values allowed ([value])');
    if (usesCustomColors) conventions.push('Custom color palette defined');
  } else if (approach === 'styled-components' || approach === 'emotion') {
    conventions.push('CSS-in-JS with template literals');
    conventions.push('Component-scoped styles');

    // Check for theme usage
    const usesTheme = fileSamples.some((f) =>
      /theme\.|props\.theme|useTheme/.test(f.content)
    );
    if (usesTheme) conventions.push('Theme-based styling');
  } else if (approach === 'css-modules') {
    conventions.push('Component-scoped CSS modules');
    conventions.push('Import as styles object');
    conventions.push('Access via styles.className');
  } else if (approach === 'sass') {
    conventions.push('Sass/SCSS preprocessing');

    const usesNesting = fileSamples.some((f) =>
      /\.scss/.test(f.path) && /&__|\$/.test(f.content)
    );
    if (usesNesting) conventions.push('BEM-style nesting with &');
  }

  return conventions;
}

/**
 * Extract styling examples from code samples
 */
function extractStylingExamples(
  fileSamples: FileSample[],
  approach: StylingPatterns['approach']
): StylingExample[] {
  const examples: StylingExample[] = [];

  if (approach === 'tailwind') {
    // Find Tailwind usage examples
    for (const sample of fileSamples) {
      const classMatch = sample.content.match(
        /className\s*=\s*["']([^"']{20,100})["']/
      );
      if (classMatch) {
        examples.push({
          description: 'Tailwind classes example',
          code: `className="${classMatch[1]}"`,
        });
        break;
      }
    }

    // Add common patterns
    examples.push({
      description: 'Container pattern',
      code: `<div className="container mx-auto px-4">`,
    });
    examples.push({
      description: 'Card pattern',
      code: `<div className="bg-white rounded-lg shadow p-6">`,
    });
  } else if (approach === 'styled-components') {
    // Find styled component examples
    for (const sample of fileSamples) {
      const styledMatch = sample.content.match(
        /const\s+\w+\s*=\s*styled\.\w+`[^`]{10,150}`/
      );
      if (styledMatch) {
        examples.push({
          description: 'Styled component example',
          code: styledMatch[0],
        });
        break;
      }
    }

    if (examples.length === 0) {
      examples.push({
        description: 'Styled component pattern',
        code: `const Button = styled.button\`
  background: blue;
  color: white;
  padding: 8px 16px;
\`;`,
      });
    }
  } else if (approach === 'css-modules') {
    examples.push({
      description: 'CSS Module import',
      code: `import styles from './Component.module.css';`,
    });
    examples.push({
      description: 'CSS Module usage',
      code: `<div className={styles.container}>`,
    });
  } else if (approach === 'emotion') {
    for (const sample of fileSamples) {
      const cssMatch = sample.content.match(/css`[^`]{10,100}`/);
      if (cssMatch) {
        examples.push({
          description: 'Emotion css example',
          code: cssMatch[0],
        });
        break;
      }
    }
  }

  return examples;
}
