export const DEMO_MODE_BANNER_TEXT = "Demo Mode — simulated posts (no live scraping)";

export function DemoModeBanner({ demoMode }: { demoMode: boolean }) {
  if (!demoMode) return null;
  return (
    <div className="demo-mode-banner" id="demo-mode-banner" role="status">
      <span className="dmb-dot" aria-hidden="true" />
      <strong className="dmb-title">{DEMO_MODE_BANNER_TEXT}</strong>
      <span className="dmb-sub">
        Scrapes use fixture data and make no external Apify calls or spend.
      </span>
      <a className="dmb-link" href="/settings#set-account" id="demo-mode-switch-link">
        Switch to Live Mode in Settings
      </a>
    </div>
  );
}
