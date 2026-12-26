"use client";

import Link from "next/link";
import type { SettingsSnapshot } from "@/server/settings/types";
import { SettingsIcon } from "./icons";
import {
  formatIsoDateTime,
  formatNumber,
  formatUsd,
  formatUtcDateTime,
  runStatusPill,
  zoneShort,
} from "./helpers";

function pillClass(tone: "green" | "amber" | "red" | "blue" | "gray"): string {
  if (tone === "red") return "pill settings-pill-red";
  return `pill ${tone}`;
}

export function SettingsRail({ snapshot }: { snapshot: SettingsSnapshot }) {
  const { lastRun, trackedCreators, nextRunAt } = snapshot.stats;
  const xPlatform = snapshot.platforms.find((platform) => platform.key === "x");
  const runPill = lastRun ? runStatusPill(lastRun.status) : null;

  return (
    <aside>
      <div className="rail-card" id="rail-last-run">
        <div className="rail-title">Last scrape</div>
        {lastRun && runPill ? (
          <>
            <div className="settings-rail-run-head">
              <b>{formatUtcDateTime(lastRun.startedAt)}</b>
              <span className={pillClass(runPill.tone)}>{runPill.label}</span>
            </div>
            <div className="run-row">
              <span>Creators</span>
              <b>
                {formatNumber(lastRun.creators)} / {formatNumber(trackedCreators)}
              </b>
            </div>
            <div className="run-row">
              <span>Posts scanned</span>
              <b>{formatNumber(lastRun.postsScanned)}</b>
            </div>
            <div className="run-row">
              <span>New posts</span>
              <b>{formatNumber(lastRun.postsNew)}</b>
            </div>
            <div className="run-row">
              <span>Cost</span>
              <b>{formatUsd(lastRun.costUsd)}</b>
            </div>
            <div className="run-row">
              <span>Contributed</span>
              <b>{formatNumber(lastRun.contributedCount)}</b>
            </div>
            {lastRun.error || lastRun.note ? (
              <div className="rail-note">{lastRun.error ?? lastRun.note}</div>
            ) : (
              <div className="rail-note">Run {lastRun.id} · trigger {lastRun.trigger}</div>
            )}
          </>
        ) : (
          <div className="rail-note" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
            No scrapes yet. Run one from the Scraping console to see its summary here.
          </div>
        )}
      </div>

      <div className="rail-card" id="rail-next-run">
        <div className="rail-title">Next run</div>
        <div className="run-row">
          <span>Daily scrape</span>
          <b>
            {snapshot.settings.dailyTime} {zoneShort(snapshot.settings.timezone)}
          </b>
        </div>
        <div className="run-row">
          <span>Next run</span>
          <b>{formatIsoDateTime(nextRunAt, snapshot.settings.timezone)}</b>
        </div>
        <div className="run-row">
          <span>Creators queued</span>
          <b>{formatNumber(trackedCreators)}</b>
        </div>
        <div className="run-row">
          <span>Source</span>
          <b>Apify · {xPlatform?.actor ?? "altimis/scweet"}</b>
        </div>
        <Link
          href="/scraping"
          className="btn sm dark"
          id="rail-open-scraping"
          style={{ width: "100%", marginTop: 10 }}
        >
          <SettingsIcon name="activity" size={14} /> Open Scraping console
        </Link>
      </div>

      <div className="rail-card" id="rail-api-mcp">
        <div className="rail-title">API & MCP</div>
        <div className="rail-note" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
          Connect Claude Code, OpenBot, Cursor, Codex or curl with a scoped Personal Access
          Token. Use the SKILL.md guide for routing and the OpenAPI spec for the REST mirror.
        </div>
        <Link
          href="#set-api-mcp"
          className="btn sm dark"
          id="rail-open-api-mcp"
          style={{ width: "100%", marginTop: 10 }}
        >
          <SettingsIcon name="key" size={14} /> Open API & MCP
        </Link>
      </div>

      <div className="rail-card" id="rail-agents">
        <div className="rail-title">Agents</div>
        <div className="rail-note" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
          Connect Cora or custom OpenBot agents with encrypted signing secrets, OpenAI-compatible
          endpoints, and a copy-MCP fallback. Send posts, creators and lists straight to an agent.
        </div>
        <Link
          href="#set-agents"
          className="btn sm dark"
          id="rail-open-agents"
          style={{ width: "100%", marginTop: 10 }}
        >
          <SettingsIcon name="zap" size={14} /> Open Agents
        </Link>
      </div>

      <div className="rail-card" id="rail-deploy">
        <div className="rail-title">Self-hosting</div>
        <div className="run-row">
          <span>Deploy</span>
          <b>Docker Compose</b>
        </div>
        <div className="run-row">
          <span>Services</span>
          <b>web · worker · postgres (+ caddy)</b>
        </div>
        <div className="run-row">
          <span>Licence</span>
          <b>AGPL-3.0</b>
        </div>
        <div className="run-row">
          <span>Version</span>
          <b>v{snapshot.version}</b>
        </div>
        <div className="rail-note">
          Workspace data stays in your own Postgres instance. Back up{" "}
          <code>OPENEDEN_MASTER_KEY</code> alongside the database so saved Apify keys stay
          decryptable.
        </div>
      </div>

      <div className="rail-card" id="rail-demo">
        <div className="rail-title">
          {snapshot.workspace.demoMode ? "About this demo" : "About this workspace"}
        </div>
        <div className="rail-note" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
          {snapshot.workspace.demoMode
            ? "Demo mode is on. Scrapes run against mocked Apify actor data with no external network calls and no spend. Outlier rules, tags, connections and Library preferences still persist to your local database."
            : "OpenEden is open-source and self-hostable under AGPL-3.0. Apify keys are encrypted at rest with AES-256-GCM, and only public post data is shared with the OpenEden Library when opted in."}
        </div>
      </div>
    </aside>
  );
}
