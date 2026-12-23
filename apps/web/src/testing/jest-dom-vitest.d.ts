/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-empty-object-type -- mirrors @testing-library/jest-dom's own ambient augmentation shape */
// Vitest 4 moved the `Assertion` interface from the `vitest` module to
// `@vitest/expect`. @testing-library/jest-dom 6.9.1 still augments the old
// module, so its matchers stop appearing on `expect(...)` under tsc. This
// shim repeats that augmentation against the new module; drop it once
// jest-dom ships Vitest 4 typings natively (6.10+ needs Node >= 22).
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

declare module '@vitest/expect' {
  interface Assertion<T = any>
    extends TestingLibraryMatchers<
      any,
      T
    > {}
  interface AsymmetricMatchersContaining
    extends TestingLibraryMatchers<
      any,
      any
    > {}
}
