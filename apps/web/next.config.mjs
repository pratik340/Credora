/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lint runs as its own CI step (`npm run lint`); don't couple it to the build.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
  experimental: {
    // @node-rs/argon2 ships a native .node binary — keep it out of the
    // webpack bundle and load it as a server-side require.
    serverComponentsExternalPackages: ['@node-rs/argon2'],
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
