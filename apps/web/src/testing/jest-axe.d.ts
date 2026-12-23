// jest-axe 11 ships plain JavaScript with no TypeScript types. This declares
// the surface we use, mirroring the runtime exports in its index.js.
declare module 'jest-axe' {
  export interface AxeNode {
    target: string[];
    html: string;
    failureSummary?: string;
  }

  export interface AxeViolation {
    id: string;
    impact: string | null;
    description: string;
    nodes: AxeNode[];
  }

  export interface AxeResults {
    violations: AxeViolation[];
    passes: unknown[];
    incomplete: unknown[];
    inapplicable: unknown[];
  }

  export interface AxeOptions {
    rules?: Record<string, { enabled: boolean }>;
  }

  export function axe(html: Element | string, options?: AxeOptions): Promise<AxeResults>;
  export function configureAxe(options?: AxeOptions): typeof axe;
}
