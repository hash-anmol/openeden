export const ONBOARDING_STEPS = [
  {
    label: "Welcome",
    title: "Your own creator discovery engine.",
    subtitle:
      "OpenEden finds the posts beating each creator's own median, across X, LinkedIn, Instagram and YouTube. Self-host it, own your data, bring your own Apify key.",
    cardTitle: "Welcome to OpenEden",
    cardSubtitle:
      "A clean workspace for the creators you track and the posts that break out. Tell us a little about you first.",
  },
  {
    label: "Connect Apify",
    title: "Bring your own Apify key.",
    subtitle:
      "OpenEden runs on your Apify account, so you only pay for what you scrape. Paste a personal API token to connect the platform actors.",
    cardTitle: "Connect your Apify account",
    cardSubtitle:
      "OpenEden uses Apify actors to collect public posts. Your token is stored encrypted on this instance and only used for runs you start.",
  },
  {
    label: "Platforms & creators",
    title: "Every platform in one workspace.",
    subtitle:
      "Turn on the platforms you care about and pick the creators to track. X starts with the 19 creators already in your library.",
    cardTitle: "Choose platforms and creators",
    cardSubtitle:
      "All four platform integrations are built in. Toggle what you want on and pick the creators to track on X.",
  },
  {
    label: "Schedule & library",
    title: "Fresh posts every morning.",
    subtitle:
      "Pick a daily scrape time and a monthly cap, and decide whether to share public posts with the OpenEden Library. Everything can be changed later.",
    cardTitle: "Set your schedule",
    cardSubtitle:
      "OpenEden wakes up on your schedule and brings back only new posts. Choose how much it can spend and whether to share public posts.",
  },
] as const;

export const ONBOARDING_POINTS = [
  ["Outliers, not noise.", "Every post is scored against that creator's own median."],
  ["Open source, self-hosted.", "One docker compose up runs the web app, worker containers and Postgres."],
  ["Your keys stay yours.", "Apify tokens are encrypted on your instance; sharing public posts is opt-in."],
] as const;

export const ONBOARDING_ROLES = [
  "Founder / GTM",
  "Marketer",
  "Creator",
  "Engineer",
  "Investor / VC",
  "Other",
] as const;

export const ONBOARDING_GOALS = [
  "Find outlier posts",
  "Track competitors",
  "Source content ideas",
  "Grow my own account",
] as const;

export const ONBOARDING_DAILY_TIMES = ["05:00", "06:00", "07:00", "09:00"] as const;

export const ONBOARDING_MAX_POSTS_OPTIONS = [100, 200, 500] as const;

export const ONBOARDING_PLATFORM_KEYS = ["x", "linkedin", "instagram", "youtube", "substack"] as const;

export const ONBOARDING_DRAFT_KEY = "_onboarding";

export const DEFAULT_ONBOARDING_WORKSPACE = "Anmol's GTM Lab";
export const DEFAULT_ONBOARDING_ROLE = "Founder / GTM";
export const DEFAULT_ONBOARDING_GOAL = "Find outlier posts";
export const DEFAULT_ONBOARDING_TIME = "06:00";
export const DEFAULT_ONBOARDING_MAX_POSTS = 200;
export const DEFAULT_ONBOARDING_BUDGET = 5;
export const DEFAULT_ONBOARDING_TIMEZONE = "Asia/Kolkata";

export const DEMO_APIFY_TOKEN_PREFIX = "apify_api_demo_";

export const ONBOARDING_LIBRARY_PLATFORMS = ["x", "linkedin", "instagram", "youtube"] as const;
