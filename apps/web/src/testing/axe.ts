import { expect } from 'vitest';
import { axe } from 'jest-axe';

/**
 * Runs axe-core over a rendered container and fails the test, listing every
 * rule violation, when the markup is not accessible.
 */
export async function expectNoAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe(container);
  expect(
    results.violations.map((violation) => `${violation.id}: ${violation.description}`),
  ).toEqual([]);
}
