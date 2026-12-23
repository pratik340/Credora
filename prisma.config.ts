// Prisma 7 CLI configuration: the schema no longer carries the datasource
// URL, so Migrate reads it from here. Seeds no longer run automatically on
// `migrate dev`/`reset` in v7 — the command lives here and runs via
// `prisma db seed`.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  // Migrate/introspect always run with DATABASE_URL set; commands that never
  // touch a database (prisma generate in CI) run without one, so the
  // datasource is only declared when the URL exists.
  datasource: process.env.DATABASE_URL
    ? { url: env('DATABASE_URL') }
    : undefined,
});
