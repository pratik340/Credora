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
};

export default nextConfig;
