/**
 * Component Pattern Detector
 * Detects component structure, naming conventions, and patterns
 */

import { readdirSync, statSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import type { ComponentPatterns, ComponentExample, DetectionResult, FileSample, FrameworkInfo } from '../types.js';

/**
 * Detect component patterns from code samples
 */
export async function detectComponents(
  projectRoot: string,
  framework: FrameworkInfo,
  fileSamples: FileSample[]
): Promise<DetectionResult<ComponentPatterns>> {
  // Filter to component files
  const componentSamples = fileSamples.filter((f) =>
    /\.(tsx|jsx|svelte|vue)$/.test(f.path) &&
    !f.path.includes('.test.') &&
    !f.path.includes('.spec.') &&
    !f.path.includes('__tests__')
  );

  if (componentSamples.length === 0) {
    return {
      success: true,
      data: {
        style: 'function',
        exportStyle: 'default',
        namingConvention: 'PascalCase',
        fileNaming: 'PascalCase',
        examples: [],
      },
      confidence: 'low',
    };
  }

  // Analyze component styles
  const styleAnalysis = analyzeComponentStyle(componentSamples);
  const exportAnalysis = analyzeExportStyle(componentSamples);
  const namingAnalysis = analyzeNamingConventions(componentSamples, projectRoot);
  const propsPattern = detectPropsPattern(componentSamples, framework);
  const stateManagement = detectStateManagement(componentSamples, framework);
  const examples = extractComponentExamples(componentSamples, framework);

  return {
    success: true,
    data: {
      style: styleAnalysis,
      exportStyle: exportAnalysis,
      namingConvention: namingAnalysis.component,
      fileNaming: namingAnalysis.file,
      propsPattern,
      stateManagement,
      examples,
    },
    confidence: 'high',
    source: 'code analysis',
  };
}

/**
 * Analyze whether components use function declarations, arrow functions, or classes
 */
function analyzeComponentStyle(samples: FileSample[]): ComponentPatterns['style'] {
  let functionCount = 0;
  let arrowCount = 0;
  let classCount = 0;

  for (const sample of samples) {
    const content = sample.content;

    // Function components: export function ComponentName() or function ComponentName()
    const functionMatches = content.match(/(?:export\s+)?function\s+[A-Z][a-zA-Z0-9]*\s*\(/g);
    if (functionMatches) functionCount += functionMatches.length;

    // Arrow function components: const ComponentName = () => or const ComponentName: FC = () =>
    const arrowMatches = content.match(/(?:export\s+)?(?:const|let)\s+[A-Z][a-zA-Z0-9]*\s*(?::\s*\w+\s*)?=\s*(?:\([^)]*\)|[a-z_]\w*)\s*=>/g);
    if (arrowMatches) arrowCount += arrowMatches.length;

    // Class components: class ComponentName extends (React.Component|Component)
    const classMatches = content.match(/class\s+[A-Z][a-zA-Z0-9]*\s+extends\s+(?:React\.)?(?:Component|PureComponent)/g);
    if (classMatches) classCount += classMatches.length;
  }

  const total = functionCount + arrowCount + classCount;
  if (total === 0) return 'function';

  if (functionCount / total > 0.6) return 'function';
  if (arrowCount / total > 0.6) return 'arrow';
  if (classCount / total > 0.6) return 'class';

  return 'mixed';
}

/**
 * Analyze export patterns (default vs named)
 */
function analyzeExportStyle(samples: FileSample[]): ComponentPatterns['exportStyle'] {
  let defaultCount = 0;
  let namedCount = 0;

  for (const sample of samples) {
    const content = sample.content;

    // Default exports
    const defaultExports = content.match(/export\s+default\s+(?:function|class|memo|forwardRef)/g);
    if (defaultExports) defaultCount += defaultExports.length;

    // Also count: export default ComponentName
    const defaultExportNames = content.match(/export\s+default\s+[A-Z][a-zA-Z0-9]*/g);
    if (defaultExportNames) defaultCount += defaultExportNames.length;

    // Named exports: export function or export const
    const namedExports = content.match(/export\s+(?:const|function|class)\s+[A-Z]/g);
    if (namedExports) namedCount += namedExports.length;
  }

  const total = defaultCount + namedCount;
  if (total === 0) return 'default';

  if (defaultCount / total > 0.6) return 'default';
  if (namedCount / total > 0.6) return 'named';

  return 'mixed';
}

/**
 * Analyze naming conventions for components and files
 */
function analyzeNamingConventions(
  samples: FileSample[],
  projectRoot: string
): { component: ComponentPatterns['namingConvention']; file: ComponentPatterns['fileNaming'] } {
  const componentNames: string[] = [];
  const fileNames: string[] = [];

  for (const sample of samples) {
    // Extract component names
    const functionMatch = sample.content.match(/(?:export\s+)?(?:default\s+)?function\s+([A-Z][a-zA-Z0-9]*)/g);
    const arrowMatch = sample.content.match(/(?:export\s+)?(?:const|let)\s+([A-Z][a-zA-Z0-9]*)\s*(?::\s*\w+\s*)?=/g);
    const classMatch = sample.content.match(/class\s+([A-Z][a-zA-Z0-9]*)\s+extends/g);

    const extractName = (match: string) => {
      const nameMatch = match.match(/(?:function|const|let|class)\s+([A-Z][a-zA-Z0-9]*)/);
      return nameMatch?.[1];
    };

    [functionMatch, arrowMatch, classMatch].forEach((matches) => {
      if (matches) {
        matches.forEach((m) => {
          const name = extractName(m);
          if (name) componentNames.push(name);
        });
      }
    });

    // Extract file names
    const fileName = basename(sample.path, extname(sample.path));
    if (fileName && !fileName.startsWith('_') && !fileName.startsWith('+')) {
      fileNames.push(fileName);
    }
  }

  return {
    component: detectNamingConvention(componentNames),
    file: detectNamingConvention(fileNames),
  };
}

/**
 * Detect naming convention from a list of names
 */
function detectNamingConvention(names: string[]): ComponentPatterns['namingConvention'] {
  if (names.length === 0) return 'PascalCase';

  let pascalCount = 0;
  let camelCount = 0;
  let kebabCount = 0;

  for (const name of names) {
    if (/^[A-Z][a-zA-Z0-9]*$/.test(name)) {
      pascalCount++;
    } else if (/^[a-z][a-zA-Z0-9]*$/.test(name)) {
      camelCount++;
    } else if (/^[a-z][a-z0-9-]*$/.test(name)) {
      kebabCount++;
    }
  }

  const total = pascalCount + camelCount + kebabCount;
  if (total === 0) return 'PascalCase';

  if (pascalCount / total > 0.6) return 'PascalCase';
  if (camelCount / total > 0.6) return 'camelCase';
  if (kebabCount / total > 0.6) return 'kebab-case';

  return 'mixed';
}

/**
 * Detect props pattern
 */
function detectPropsPattern(samples: FileSample[], framework: FrameworkInfo): string | undefined {
  // Look for common props patterns
  const patterns: Record<string, number> = {
    'destructured inline': 0,
    'Props interface': 0,
    'Props type': 0,
    'PropTypes': 0,
  };

  for (const sample of samples) {
    const content = sample.content;

    // Destructured inline: function Component({ prop1, prop2 })
    if (/function\s+\w+\s*\(\s*\{[^}]+\}/.test(content)) {
      patterns['destructured inline']++;
    }

    // Props interface: interface ComponentProps
    if (/interface\s+\w+Props\s*\{/.test(content)) {
      patterns['Props interface']++;
    }

    // Props type: type ComponentProps =
    if (/type\s+\w+Props\s*=/.test(content)) {
      patterns['Props type']++;
    }

    // PropTypes
    if (/\.propTypes\s*=/.test(content)) {
      patterns['PropTypes']++;
    }
  }

  // Find most common pattern
  let maxPattern = '';
  let maxCount = 0;
  for (const [pattern, count] of Object.entries(patterns)) {
    if (count > maxCount) {
      maxCount = count;
      maxPattern = pattern;
    }
  }

  return maxCount > 0 ? maxPattern : undefined;
}

/**
 * Detect state management library
 */
function detectStateManagement(samples: FileSample[], framework: FrameworkInfo): string | undefined {
  const stateLibraries: Record<string, number> = {
    'Redux': 0,
    'Zustand': 0,
    'Jotai': 0,
    'Recoil': 0,
    'MobX': 0,
    'XState': 0,
    'React Query': 0,
    'SWR': 0,
    'Context API': 0,
  };

  for (const sample of samples) {
    const content = sample.content;

    if (/from\s+['"]react-redux['"]|useDispatch|useSelector/.test(content)) {
      stateLibraries['Redux']++;
    }
    if (/from\s+['"]zustand['"]|create\s*\(\s*\(set\)/.test(content)) {
      stateLibraries['Zustand']++;
    }
    if (/from\s+['"]jotai['"]|useAtom/.test(content)) {
      stateLibraries['Jotai']++;
    }
    if (/from\s+['"]recoil['"]|useRecoilState/.test(content)) {
      stateLibraries['Recoil']++;
    }
    if (/from\s+['"]mobx-react['"]|@observable|@observer/.test(content)) {
      stateLibraries['MobX']++;
    }
    if (/from\s+['"]@xstate\/react['"]|useMachine/.test(content)) {
      stateLibraries['XState']++;
    }
    if (/from\s+['"]@tanstack\/react-query['"]|useQuery|useMutation/.test(content)) {
      stateLibraries['React Query']++;
    }
    if (/from\s+['"]swr['"]|useSWR/.test(content)) {
      stateLibraries['SWR']++;
    }
    if (/useContext\s*\(|createContext/.test(content)) {
      stateLibraries['Context API']++;
    }
  }

  // Find most used library
  let maxLib = '';
  let maxCount = 0;
  for (const [lib, count] of Object.entries(stateLibraries)) {
    if (count > maxCount) {
      maxCount = count;
      maxLib = lib;
    }
  }

  return maxCount > 0 ? maxLib : undefined;
}

/**
 * Extract component examples from samples
 */
function extractComponentExamples(samples: FileSample[], framework: FrameworkInfo): ComponentExample[] {
  const examples: ComponentExample[] = [];

  // Find a good representative component
  for (const sample of samples.slice(0, 5)) {
    const content = sample.content;
    const fileName = basename(sample.path);

    // Try to extract a clean component definition
    // Look for the main component function
    const functionMatch = content.match(
      /(?:export\s+(?:default\s+)?)?function\s+([A-Z][a-zA-Z0-9]*)\s*\([^)]*\)\s*(?::\s*\w+\s*)?\{[\s\S]*?(?=\n(?:export|function|const\s+[A-Z])|$)/
    );

    if (functionMatch && functionMatch[0].length < 500) {
      // Truncate if too long
      let code = functionMatch[0];
      if (code.length > 300) {
        code = code.slice(0, 300) + '\n  // ...\n}';
      }

      examples.push({
        name: functionMatch[1],
        description: `Component from ${fileName}`,
        code: code.trim(),
      });

      if (examples.length >= 2) break;
    }
  }

  // If no examples found, create a template based on detected patterns
  if (examples.length === 0) {
    if (framework.name === 'Remix') {
      examples.push({
        name: 'PageComponent',
        description: 'Typical Remix route component',
        code: `export default function PageComponent() {
  return (
    <div>
      {/* Content */}
    </div>
  );
}`,
      });
    } else {
      examples.push({
        name: 'Component',
        description: 'Typical component pattern',
        code: `export default function Component() {
  return (
    <div>
      {/* Content */}
    </div>
  );
}`,
      });
    }
  }

  return examples;
}
