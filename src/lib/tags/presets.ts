export interface TagStarterPreset {
  name: string;
  color?: string;
}

export const TAG_STARTER_PRESETS: TagStarterPreset[] = [
  { name: "SaaS" },
  { name: "Storytelling" },
  { name: "AI" },
  { name: "Design" },
  { name: "Fitness" },
  { name: "Finance" },
  { name: "Cooking" },
  { name: "Vlog" },
];

export const LEGACY_STARTER_PRESETS: TagStarterPreset[] = [
  { name: "GTM Engineer" },
  { name: "Founder" },
  { name: "Content & Creative" },
  { name: "AI & Automation" },
];
