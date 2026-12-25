/**
 * PostCSS pipeline for the web app (Next.js 16 supports a custom PostCSS
 * config — see node_modules/next/dist/docs/pages/guides/post-css.md).
 *
 * The single plugin is Tailwind CSS v4's PostCSS entry point. Next.js keeps
 * its built-in autoprefixer alongside custom plugins, so no separate
 * autoprefixer entry is needed (Tailwind v4 handles modern syntax natively).
 */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
