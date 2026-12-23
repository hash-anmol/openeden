#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

try {
  process.loadEnvFile(".env");
} catch {}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const journalPath = join(process.cwd(), "drizzle", "meta", "_journal.json");
if (!existsSync(journalPath)) {
  console.error("No migration journal found at drizzle/meta/_journal.json (run pnpm db:generate)");
  process.exit(1);
}

const journal = JSON.parse(readFileSync(journalPath, "utf8"));
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(`create table if not exists "__drizzle_migrations" (
    id serial primary key,
    hash text not null unique,
    created_at bigint not null
  )`);
  const { rows } = await client.query(`select hash from "__drizzle_migrations"`);
  const applied = new Set(rows.map((r) => r.hash));
  for (const entry of journal.entries) {
    const file = join(process.cwd(), "drizzle", entry.tag + ".sql");
    if (applied.has(String(entry.idx))) continue;
    if (!existsSync(file)) {
      throw new Error("Missing migration SQL: " + file);
    }
    const sql = readFileSync(file, "utf8");
    const statements = sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
    await client.query("begin");
    try {
      for (const statement of statements) {
        await client.query(statement);
      }
      await client.query("insert into \"__drizzle_migrations\" (hash, created_at) values ($1, $2)", [String(entry.idx), Date.now()]);
      await client.query("commit");
      console.log("Applied", entry.tag);
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
  }
  console.log("Migrations up to date");
} finally {
  await client.end();
}
