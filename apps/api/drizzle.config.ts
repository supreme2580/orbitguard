import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Generation is offline; this URL is only used by drizzle-kit push/studio.
    url: process.env.DATABASE_URL ?? 'postgresql://localhost:5432/orbitguard',
  },
});
