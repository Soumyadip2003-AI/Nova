import 'dotenv/config'
import { defineConfig } from "prisma/config";

// Allow `prisma generate` during install/CI without requiring a live DATABASE_URL.
// Runtime DB commands (`migrate deploy`, `seed`) require a real DATABASE_URL.
const databaseUrl =
  process.env.DATABASE_URL?.trim() ||
  "postgresql://placeholder:placeholder@127.0.0.1:5432/nova";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: databaseUrl,
  },
  migrations: {
    path: "prisma/migrations",
    seed: `tsx prisma/seed.ts`,
  },
});
