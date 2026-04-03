/**
 * Codebase Analysis Layer
 * Provides deep understanding of project structure and conventions
 */

export * from './types.js';
export { analyzeCodebase } from './analyzer.js';
export {
  hasCodebaseMemory,
  loadCodebaseMemory,
  saveCodebaseMemory,
  appendSuccessfulPattern,
  formatForPrompt,
  // User metrics
  hasUserMetrics,
  loadUserMetrics,
  createDefaultMetrics,
  formatUserMetricsForPrompt,
  type UserMetric,
} from './memory.js';
export { detectFramework, getFrameworkContext } from './detectors/framework.js';
export { detectRouting } from './detectors/routing.js';
export { detectImports, getRecommendedImport } from './detectors/imports.js';
export { detectComponents } from './detectors/components.js';
export { detectDatabase } from './detectors/database.js';
export { detectTesting } from './detectors/testing.js';
export { detectStyling } from './detectors/styling.js';
