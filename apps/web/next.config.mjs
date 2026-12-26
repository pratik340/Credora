import { nextHeadersConfig } from './src/lib/security/headers.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Security response headers on every route (CSP, HSTS, framing, MIME).
  // The async-function form stays — it is the stable supported shape in
  // Next 16 as well.
  headers: async () => nextHeadersConfig(),
  // Lint runs as its own CI step (`npm run lint`); don't couple it to the
  // build. (The `eslint` key is obsolete in Next 16 with `next lint` removed,
  // but an explicit build-time lint pass was never wanted here.)
  typescript: { ignoreBuildErrors: false },
  // Reverse-proxy accommodation: behind the Obvious hosting proxy the browser
  // Origin differs from the proxy-forwarded x-forwarded-host, and Next aborts
  // every Server Action unless the Origin is explicitly trusted. Hosts come
  // from SERVER_ACTION_ALLOWED_ORIGINS (comma-separated); empty by default, so
  // plain deployments keep strict same-origin checking.
  experimental: {
    serverActions: {
      allowedOrigins: process.env.SERVER_ACTION_ALLOWED_ORIGINS
        ? process.env.SERVER_ACTION_ALLOWED_ORIGINS.split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    },
  },
  // Next 16: moved out of experimental.serverComponentsExternalPackages.
  // @node-rs/argon2 ships a native .node binary — keep it out of the server
  // bundle and load it as a server-side require.
  serverExternalPackages: ['@node-rs/argon2'],
  // The client-side error boundary (src/app/error.tsx) must render the support
  // link when SUPPORT_CONTACT_URL is configured. Next.js exposes ONLY
  // NEXT_PUBLIC_* vars to client bundles by default (verified empirically:
  // without this mapping the value never reaches the client chunks, so the
  // link could never appear). This build-time mapping inlines the value into
  // the client bundle; the server-side contract in lib/support.ts is
  // unchanged. It is a public contact destination — safe to expose.
  env: {
    SUPPORT_CONTACT_URL: process.env.SUPPORT_CONTACT_URL,
  },
  // Next 16 removed experimental.instrumentationHook: src/instrumentation.ts
  // is the stable boot hook now (Node runtime only; validates critical env
  // vars at server start). No flag needed.
  webpack: (config) => {
    // The engine uses TypeScript ESM-style relative imports ("./x.js" for
    // ./x.ts). tsc and vitest resolve these natively; webpack needs the
    // explicit extension alias so the engine stays import-touchable in the
    // server bundle without rewriting its specifiers. Only meaningful when
    // building with webpack (see the `build` script); ignored under the
    // default Turbopack build.
    config.resolve = { ...config.resolve, extensionAlias: { '.js': ['.ts', '.tsx', '.js'] } };
    return config;
  },
};

export default nextConfig;
