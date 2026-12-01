import { defineConfig } from 'prisma/config';

// DATABASE_URL is read lazily: `prisma generate` runs without a database.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
