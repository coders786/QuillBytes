import path from "path";
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

/**
 * SQLite lives at <project-root>/db/custom.db in dev.
 * In the production (standalone/serverless) bundle, next's server.js chdirs to
 * the bundle root, so process.cwd() + db/custom.db resolves the traced copy
 * shipped via next.config.ts outputFileTracingIncludes — both worlds, one rule.
 */
const dbUrl =
  process.env.SQLITE_DB_URL ??
  `file:${path.resolve(process.cwd(), "db", "custom.db")}`;

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: dbUrl,
    log: ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
