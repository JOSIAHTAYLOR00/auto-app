/**
 * Baseline Layer
 * Capture project state before experiments and detect regressions
 */

export * from './types.js';
export {
  captureBaseline,
  saveBaseline,
  loadBaseline,
  hasBaseline,
} from './capture.js';
export {
  compareToBaseline,
  formatRegressionReportForPrompt,
} from './compare.js';
export {
  detectTestFramework,
  parseTestOutput,
  type TestFramework,
  type ParsedTestOutput,
} from './parsers/index.js';
