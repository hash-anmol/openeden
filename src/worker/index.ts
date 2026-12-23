import { getBoss, closeBoss, QUEUE } from "@/server/jobs/queue";
import { JOB_HANDLERS } from "@/server/jobs/registry";

async function main() {
  const boss = await getBoss();
  for (const reg of JOB_HANDLERS) {
    await boss.createQueue(reg.name);
    await boss.work(reg.name, reg.options, reg.handler);
  }
  await boss.schedule(QUEUE.SCHEDULER, "*/15 * * * *", {}, { id: "openeden-daily-scheduler" });
  await boss.schedule(QUEUE.RAW_RETENTION, "0 3 * * 0", { days: 30 }, { id: "openeden-weekly-retention" });
  console.log(`[worker] registered ${JOB_HANDLERS.length} handlers`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[worker] ${signal} received, stopping`);
    await closeBoss();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[worker] fatal:", err);
  process.exit(1);
});
