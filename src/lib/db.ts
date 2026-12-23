import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "@/db/schema";

declare global {
  var __openedenPool: Pool | undefined;
}

export const pool =
  globalThis.__openedenPool ??
  new Pool({
    connectionString: env.DATABASE_URL,
    max: 15,
    idleTimeoutMillis: 30000,
  });

if (process.env.NODE_ENV !== "production") globalThis.__openedenPool = pool;

export const db = drizzle(pool, { schema });

export type Database = typeof db;
