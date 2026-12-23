import { pool } from "@/lib/db";

export async function migrate() {
  const client = await pool.connect();
  try {
    const { readFileSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const journalPath = join(process.cwd(), "drizzle", "meta", "_journal.json");
    if (!existsSync(journalPath)) throw new Error("Missing drizzle/meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    await client.query(`create table if not exists "__drizzle_migrations" (
      id serial primary key, hash text not null unique, created_at bigint not null)`);
    const { rows } = await client.query(`select hash from "__drizzle_migrations"`);
    const applied = new Set(rows.map((r: { hash: string }) => r.hash));
    for (const entry of journal.entries) {
      if (applied.has(String(entry.idx))) continue;
      const file = join(process.cwd(), "drizzle", entry.tag + ".sql");
      const statements = readFileSync(file, "utf8")
        .split("--> statement-breakpoint")
        .map((s: string) => s.trim())
        .filter(Boolean);
      await client.query("begin");
      try {
        for (const statement of statements) await client.query(statement);
        await client.query(`insert into "__drizzle_migrations" (hash, created_at) values ($1, $2)`, [
          String(entry.idx),
          Date.now(),
        ]);
        await client.query("commit");
        console.log("Applied", entry.tag);
      } catch (err) {
        await client.query("rollback");
        throw err;
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error(err);
  process.exit(1);
});
