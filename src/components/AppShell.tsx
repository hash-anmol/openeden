"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { Icon } from "@/components/ui";
import { DemoModeBanner } from "@/components/DemoModeBanner";
import { AgentsProvider, useAgents } from "@/components/agents/AgentsProvider";
import { AgentChatDrawer } from "@/components/agents/AgentChatDrawer";
import { ExploreTabs, exploreTabForPath } from "@/components/explore/ExploreTabs";

const NAV = [
  {
    href: "/discover",
    label: "Explore",
    icon: "compass",
    prefixes: ["/discover", "/creators", "/lists"],
  },
  { href: "/scraping", label: "Scraping", icon: "activity", prefixes: ["/scraping"] },
  { href: "/settings", label: "Settings", icon: "settings", prefixes: ["/settings"] },
] as const;

export interface AppShellProps {
  userName: string;
  userEmail: string;
  workspaceName: string;
  demoMode: boolean;
  counts: { posts: number; creators: number; lists: number };
  children: React.ReactNode;
}

function AgentTopBarButton() {
  const { openDrawer, activeCount, unreadCount, defaultAgent, drawerOpen } = useAgents();
  const badge = activeCount > 0 ? activeCount : unreadCount;
  const title = `Agent chat · ${activeCount} active · ${unreadCount} unread${
    defaultAgent ? ` · default: ${defaultAgent.name}` : ""
  }`;
  return (
    <button
      type="button"
      className={`agent-top-btn ${drawerOpen ? "active" : ""}`.trim()}
      id="agent-drawer-toggle"
      title={title}
      aria-label={title}
      aria-expanded={drawerOpen}
      onClick={() => openDrawer()}
    >
      <Icon name="sparkle" size={14} />
      <span>Agent</span>
      {badge > 0 ? (
        <span className={`agent-top-badge ${activeCount > 0 ? "active" : ""}`.trim()}>{badge}</span>
      ) : null}
    </button>
  );
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function AppShell({
  userName,
  userEmail,
  workspaceName,
  demoMode,
  counts,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const active =
    NAV.find((item) => item.prefixes.some((prefix) => matchesPrefix(pathname, prefix))) ??
    NAV[0];
  const exploreTab = exploreTabForPath(pathname);

  async function signOut() {
    await fetch("/api/auth/sign-out", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <AgentsProvider>
      <div className="app-shell">
        <aside className="sidebar" aria-label="Primary navigation">
          <div className="sb-top">
            <Link href="/discover" className="sb-brand">
              <span className="sb-brand-mark">
                <BrandMark size={16} />
              </span>
              <span className="sb-brand-name">OpenEden</span>
              <span className="sb-brand-oss">OSS</span>
            </Link>
          </div>
          <nav className="sb-nav" aria-label="Sections">
            {NAV.map((item) => {
              const isActive = active.href === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`sb-item ${isActive ? "active" : ""}`.trim()}
                  aria-current={isActive ? "page" : undefined}
                >
                  <span className="sb-item-ico">
                    <Icon name={item.icon} size={16} />
                  </span>
                  <span>{item.label}</span>
                  {item.href === "/scraping" ? (
                    <span className="sb-item-live">
                      <i /> Live
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
          <div className="sb-label">Workspace</div>
          <div className="sb-sub" style={{ cursor: "default" }}>
            <Icon name="check" size={13} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {workspaceName}
            </span>
            <span className="dot-ok" />
          </div>
          <div className="sb-account">
            <span className="sb-account-avatar">{(userName || "A").slice(0, 1).toUpperCase()}</span>
            <div style={{ minWidth: 0 }}>
              <div className="sb-account-name">{userName}</div>
              <div className="sb-account-sub" title={userEmail}>
                {userEmail}
              </div>
            </div>
            <button
              className="sb-icon-btn sb-account-btn"
              title="Sign out"
              aria-label="Sign out"
              onClick={signOut}
            >
              <Icon name="logout" size={14} />
            </button>
          </div>
        </aside>
        <div className="main-col">
          <div className="tabs-bar">
            <div className="tabs-inner">
              <div className="tabs-left">
                {exploreTab ? (
                  <ExploreTabs pathname={pathname} counts={counts} />
                ) : (
                  <span className="top-tab active">{active.label}</span>
                )}
              </div>
              <div className="tabs-right">
                <AgentTopBarButton />
                {demoMode ? (
                  <span className="demo-pill">
                    <span className="dot" /> Demo mode
                  </span>
                ) : null}
                <span className="user-avatar" title={`${userName} · ${userEmail}`}>
                  {(userName || "A").slice(0, 2).toUpperCase()}
                </span>
              </div>
            </div>
          </div>
          <DemoModeBanner demoMode={demoMode} />
          <main className="page">{children}</main>
        </div>
      </div>
      <AgentChatDrawer />
    </AgentsProvider>
  );
}
