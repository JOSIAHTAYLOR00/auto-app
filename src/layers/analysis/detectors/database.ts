/**
 * Database Pattern Detector
 * Detects ORM, database connections, and data access patterns
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabasePatterns, DatabaseExample, DetectionResult, FileSample } from '../types.js';

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const ORM_PATTERNS = [
  { name: 'Prisma', deps: ['@prisma/client', 'prisma'], schemaGlob: 'prisma/schema.prisma' },
  { name: 'Drizzle', deps: ['drizzle-orm'], schemaGlob: 'drizzle/' },
  { name: 'TypeORM', deps: ['typeorm'], schemaGlob: 'src/entity/' },
  { name: 'Sequelize', deps: ['sequelize'], schemaGlob: 'models/' },
  { name: 'Mongoose', deps: ['mongoose'], schemaGlob: 'models/' },
  { name: 'Kysely', deps: ['kysely'], schemaGlob: '' },
  { name: 'Knex', deps: ['knex'], schemaGlob: 'migrations/' },
  { name: 'MikroORM', deps: ['@mikro-orm/core'], schemaGlob: 'src/entities/' },
];

/**
 * Detect database patterns from package.json and code samples
 */
export async function detectDatabase(
  projectRoot: string,
  fileSamples: FileSample[]
): Promise<DetectionResult<DatabasePatterns>> {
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

  // Detect ORM
  let orm: { name: string; version?: string; schemaGlob: string } | null = null;
  for (const pattern of ORM_PATTERNS) {
    for (const dep of pattern.deps) {
      if (dep in allDeps) {
        orm = {
          name: pattern.name,
          version: allDeps[dep]?.replace(/[\^~]/, ''),
          schemaGlob: pattern.schemaGlob,
        };
        break;
      }
    }
    if (orm) break;
  }

  if (!orm) {
    return {
      success: true,
      data: {
        examples: [],
      },
      confidence: 'low',
    };
  }

  // Find schema location
  const schemaLocation = findSchemaLocation(projectRoot, orm);

  // Find client location
  const clientLocation = findClientLocation(projectRoot, fileSamples, orm);

  // Detect migration pattern
  const migrationPattern = detectMigrationPattern(projectRoot, orm);

  // Detect access pattern
  const accessPattern = detectAccessPattern(fileSamples, orm);

  // Extract examples
  const examples = extractDatabaseExamples(fileSamples, orm);

  return {
    success: true,
    data: {
      orm: orm.name,
      ormVersion: orm.version,
      schemaLocation,
      clientLocation,
      migrationPattern,
      accessPattern,
      examples,
    },
    confidence: 'high',
    source: 'package.json',
  };
}

/**
 * Find the schema/model location
 */
function findSchemaLocation(
  projectRoot: string,
  orm: { name: string; schemaGlob: string }
): string | undefined {
  const commonLocations: Record<string, string[]> = {
    'Prisma': ['prisma/schema.prisma', 'schema.prisma'],
    'Drizzle': ['drizzle/schema.ts', 'src/db/schema.ts', 'src/schema.ts', 'db/schema.ts'],
    'TypeORM': ['src/entity', 'src/entities', 'entities'],
    'Sequelize': ['models', 'src/models'],
    'Mongoose': ['models', 'src/models'],
    'MikroORM': ['src/entities', 'entities'],
    'Kysely': ['src/db/types.ts', 'db/types.ts'],
    'Knex': ['migrations', 'src/db'],
  };

  const locations = commonLocations[orm.name] || [];
  for (const location of locations) {
    const fullPath = join(projectRoot, location);
    if (existsSync(fullPath)) {
      return location;
    }
  }

  return undefined;
}

/**
 * Find where the database client is initialized/exported
 */
function findClientLocation(
  projectRoot: string,
  fileSamples: FileSample[],
  orm: { name: string }
): string | undefined {
  // Common patterns for db client location
  const clientPatterns: Record<string, RegExp> = {
    'Prisma': /new\s+PrismaClient|export\s+(?:const|let)\s+(?:db|prisma)\s*=/,
    'Drizzle': /drizzle\s*\(|export\s+(?:const|let)\s+db\s*=/,
    'TypeORM': /createConnection|DataSource|getRepository/,
    'Sequelize': /new\s+Sequelize/,
    'Mongoose': /mongoose\.connect|createConnection/,
    'Kysely': /new\s+Kysely/,
    'Knex': /knex\s*\(/,
    'MikroORM': /MikroORM\.init/,
  };

  const pattern = clientPatterns[orm.name];
  if (!pattern) return undefined;

  // Search in common locations first
  const commonClientFiles = [
    'app/lib/db.server.ts',
    'app/lib/db.ts',
    'src/lib/db.server.ts',
    'src/lib/db.ts',
    'src/db/index.ts',
    'src/db/client.ts',
    'lib/db.ts',
    'lib/prisma.ts',
    'db/index.ts',
  ];

  for (const file of commonClientFiles) {
    const fullPath = join(projectRoot, file);
    if (existsSync(fullPath)) {
      try {
        const content = readFileSync(fullPath, 'utf-8');
        if (pattern.test(content)) {
          return file;
        }
      } catch {
        // Skip unreadable files
      }
    }
  }

  // Search in file samples
  for (const sample of fileSamples) {
    if (pattern.test(sample.content)) {
      // Return relative path
      const relativePath = sample.path.replace(projectRoot + '/', '');
      return relativePath;
    }
  }

  return undefined;
}

/**
 * Detect migration pattern
 */
function detectMigrationPattern(
  projectRoot: string,
  orm: { name: string }
): string | undefined {
  const migrationPatterns: Record<string, { dir: string; description: string }> = {
    'Prisma': { dir: 'prisma/migrations', description: 'prisma migrate dev' },
    'Drizzle': { dir: 'drizzle', description: 'drizzle-kit generate' },
    'TypeORM': { dir: 'migrations', description: 'typeorm migration:run' },
    'Sequelize': { dir: 'migrations', description: 'sequelize-cli db:migrate' },
    'Knex': { dir: 'migrations', description: 'knex migrate:latest' },
    'MikroORM': { dir: 'migrations', description: 'mikro-orm migration:create' },
  };

  const pattern = migrationPatterns[orm.name];
  if (!pattern) return undefined;

  const migrationDir = join(projectRoot, pattern.dir);
  if (existsSync(migrationDir)) {
    return pattern.description;
  }

  return undefined;
}

/**
 * Detect data access pattern
 */
function detectAccessPattern(
  fileSamples: FileSample[],
  orm: { name: string }
): string | undefined {
  // Look for common access patterns
  const patterns: Record<string, { regex: RegExp; description: string }[]> = {
    'Prisma': [
      { regex: /db\.\w+\.findMany|db\.\w+\.findUnique/, description: 'Repository pattern via Prisma client' },
      { regex: /prisma\.\w+\./, description: 'Direct Prisma client access' },
    ],
    'Drizzle': [
      { regex: /db\.select\(\)|db\.insert\(\)/, description: 'Query builder pattern' },
      { regex: /from\s+['"]drizzle-orm['"]/, description: 'Drizzle ORM queries' },
    ],
    'TypeORM': [
      { regex: /getRepository|Repository</, description: 'Repository pattern' },
      { regex: /\.createQueryBuilder\(/, description: 'Query builder pattern' },
    ],
    'Sequelize': [
      { regex: /\.findAll\(|\.findOne\(/, description: 'Active Record pattern' },
    ],
    'Mongoose': [
      { regex: /\.find\(|\.findOne\(|\.findById\(/, description: 'Mongoose queries' },
      { regex: /Schema\s*\(/, description: 'Schema-based models' },
    ],
  };

  const ormPatterns = patterns[orm.name] || [];
  for (const sample of fileSamples) {
    for (const pattern of ormPatterns) {
      if (pattern.regex.test(sample.content)) {
        return pattern.description;
      }
    }
  }

  return undefined;
}

/**
 * Extract database usage examples
 */
function extractDatabaseExamples(
  fileSamples: FileSample[],
  orm: { name: string }
): DatabaseExample[] {
  const examples: DatabaseExample[] = [];

  // ORM-specific example extraction
  const extractors: Record<string, (content: string) => DatabaseExample[]> = {
    'Prisma': (content) => {
      const examples: DatabaseExample[] = [];

      // Find queries
      const queryMatch = content.match(/(?:await\s+)?(?:db|prisma)\.\w+\.(findMany|findUnique|create|update|delete)\([^)]*\)/g);
      if (queryMatch) {
        for (const query of queryMatch.slice(0, 2)) {
          examples.push({
            description: 'Prisma query',
            code: query,
          });
        }
      }

      return examples;
    },
    'Drizzle': (content) => {
      const examples: DatabaseExample[] = [];

      const queryMatch = content.match(/db\.(?:select|insert|update|delete)\([^)]*\)(?:\.[^;]+)?/g);
      if (queryMatch) {
        for (const query of queryMatch.slice(0, 2)) {
          examples.push({
            description: 'Drizzle query',
            code: query,
          });
        }
      }

      return examples;
    },
  };

  const extractor = extractors[orm.name];
  if (extractor) {
    for (const sample of fileSamples) {
      const sampleExamples = extractor(sample.content);
      examples.push(...sampleExamples);
      if (examples.length >= 3) break;
    }
  }

  // Add generic example if none found
  if (examples.length === 0) {
    if (orm.name === 'Prisma') {
      examples.push({
        description: 'Typical Prisma query pattern',
        code: `const users = await db.user.findMany({
  where: { active: true },
  include: { posts: true },
});`,
      });
    } else if (orm.name === 'Drizzle') {
      examples.push({
        description: 'Typical Drizzle query pattern',
        code: `const users = await db.select().from(users).where(eq(users.active, true));`,
      });
    }
  }

  return examples;
}
