/**
 * Goal Validator
 * Validates parsed goals for completeness and feasibility
 */

import type { Goal, GoalValidationResult } from './types.js';

/**
 * Validate a parsed goal
 */
export function validateGoal(goal: Goal): GoalValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Required fields
  if (!goal.id) {
    errors.push('Goal must have an ID');
  }

  if (!goal.originalPrompt || goal.originalPrompt.trim().length === 0) {
    errors.push('Goal must have an original prompt');
  }

  if (!goal.summary || goal.summary.trim().length === 0) {
    errors.push('Goal must have a summary');
  }

  if (!goal.description || goal.description.trim().length === 0) {
    errors.push('Goal must have a description');
  }

  // Success criteria
  if (!goal.successCriteria || goal.successCriteria.length === 0) {
    warnings.push('Goal has no success criteria defined');
  }

  // Metrics
  if (!goal.metrics || goal.metrics.length === 0) {
    warnings.push('Goal has no metrics defined - will use default (tests)');
  } else {
    const totalWeight = goal.metrics.reduce((sum, m) => sum + m.weight, 0);
    if (Math.abs(totalWeight - 1) > 0.01) {
      warnings.push(`Metric weights sum to ${totalWeight.toFixed(2)} instead of 1.0`);
    }
  }

  // Target paths
  if (goal.targetPaths && goal.targetPaths.length > 0) {
    for (const path of goal.targetPaths) {
      if (path.includes('..')) {
        errors.push(`Target path contains unsafe pattern: ${path}`);
      }
    }
  }

  // Exclude paths
  if (goal.excludePaths && goal.excludePaths.length > 0) {
    for (const path of goal.excludePaths) {
      if (path.includes('..')) {
        errors.push(`Exclude path contains unsafe pattern: ${path}`);
      }
    }
  }

  // Scope vs target paths
  if (goal.scope === 'file' && (!goal.targetPaths || goal.targetPaths.length === 0)) {
    warnings.push('Goal scope is "file" but no target paths specified');
  }

  // Quantitative criteria should have targets
  for (const criterion of goal.successCriteria || []) {
    if (criterion.type === 'quantitative') {
      if (criterion.target === undefined && criterion.metric === undefined) {
        warnings.push(`Quantitative criterion "${criterion.description}" has no target or metric`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Check if a goal is actionable (can be worked on)
 */
export function isGoalActionable(goal: Goal): boolean {
  const validation = validateGoal(goal);

  if (!validation.valid) {
    return false;
  }

  // Must have at least some guidance
  if (!goal.targetPaths?.length && goal.scope === 'file') {
    return false;
  }

  return true;
}

/**
 * Normalize metric weights to sum to 1
 */
export function normalizeGoalMetrics(goal: Goal): Goal {
  if (!goal.metrics || goal.metrics.length === 0) {
    return {
      ...goal,
      metrics: [{ name: 'tests', type: 'tests', weight: 1 }],
    };
  }

  const totalWeight = goal.metrics.reduce((sum, m) => sum + m.weight, 0);

  if (totalWeight === 0) {
    const evenWeight = 1 / goal.metrics.length;
    return {
      ...goal,
      metrics: goal.metrics.map((m) => ({ ...m, weight: evenWeight })),
    };
  }

  return {
    ...goal,
    metrics: goal.metrics.map((m) => ({
      ...m,
      weight: m.weight / totalWeight,
    })),
  };
}
