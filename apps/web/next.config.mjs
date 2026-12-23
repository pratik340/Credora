import { nextHeadersConfig } from './src/lib/security/headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Security response headers on every route (CSP, HSTS, framing, MIME).
  // Next 14 requires the async-function form — the bare array is rejected by
  // config validation (observed as a silent no-op in the smoke test).
  headers: async () => nextHeadersConfig(),
  // Lint runs as its own CI step (`npm run lint`); don't couple it to the build.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
  experimental: {
    // @node-rs/argon2 ships a native .node binary — keep it out of the
    // webpack bundle and load it as a server-side require.
    serverComponentsExternalPackages: ['@node-rs/argon2'],
    // Enables the src/instrumentation.ts boot hook (Next 14 flag; this app
    // runs Node only). Validates critical env vars at server start.
    instrumentationHook: true,
  },
  webpack: (config) => {
    // The engine uses TypeScript ESM-style relative imports ("./x.js" for
    // ./x.ts). tsc and vitest resolve these natively; webpack needs the
    // explicit extension alias so the engine stays import-touchable in the
    // server bundle without rewriting its specifiers.
    config.resolve = { ...config.resolve, extensionAlias: { '.js': ['.ts', '.tsx', '.js'] } };
    return config;
  },
};

export default nextConfig;
