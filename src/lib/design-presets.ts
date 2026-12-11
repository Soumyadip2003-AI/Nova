export const DESIGN_PRESET_IDS = [
  "editorial",
  "saas",
  "dark-studio",
  "commerce",
  "dashboard",
  "consumer",
] as const;

export type DesignPresetId = (typeof DESIGN_PRESET_IDS)[number];

export interface DesignPreset {
  id: DesignPresetId;
  name: string;
  tagline: string;
  swatches: [string, string, string];
  typography: string;
  paletteGuidance: string;
  layoutGuidance: string;
  antiSlopRules: string;
}

export const DESIGN_PRESETS: readonly DesignPreset[] = [
  {
    id: "editorial",
    name: "Editorial Ink",
    tagline: "Crisp ink on warm paper, serif display",
    swatches: ["#FAFAF8", "#111827", "#B45309"],
    typography:
      "Pair Playfair_Display or Newsreader (serif display headings with tight -0.02em tracking) with Inter or Plus_Jakarta_Sans (clean 16px body copy, 1.65 line-height) via next/font/google. Cap long-form reading widths around 65ch and use tabular-nums on dates and counters.",
    paletteGuidance:
      "Use warm paper (#FAFAF8) as the page canvas, deep ink (#111827) for primary text, warm stone (#57534E) for secondary captions, crisp 1px hairlines (#E7E5E4), and warm ochre-amber (#B45309) sparingly for links, active rules, and primary CTAs.",
    layoutGuidance:
      "Prioritize generous whitespace, editorial grid proportions, crisp 1px structural rules over heavy drop shadows, clear issue/section hierarchy, and uncrowded vertical rhythm.",
    antiSlopRules:
      "Avoid purple-indigo AI gradients, floating glassmorphism cards, pill-badge spam, centered walls of prose, and Lorem Ipsum boilerplate.",
  },
  {
    id: "saas",
    name: "Clean SaaS",
    tagline: "Crisp white, slate & royal cobalt",
    swatches: ["#FFFFFF", "#0F172A", "#2563EB"],
    typography:
      "Pair Plus_Jakarta_Sans or Inter (crisp semibold/bold headings at -0.03em tracking) with JetBrains_Mono for IDs, keyboard shortcuts, and code snippets via next/font/google. Use tabular-nums on metrics, pricing, and counts.",
    paletteGuidance:
      "Keep a crisp white canvas (#FFFFFF) with subtle cool panels (#F8FAFC), dark slate ink (#0F172A), muted slate labels (#475569), 1px borders (#E2E8F0), and royal cobalt (#2563EB) strictly for primary actions, active tabs, and focus rings.",
    layoutGuidance:
      "Use tight, disciplined card grids with consistent internal padding, 1px border elevation rather than heavy shadows, scannable toolbar rows, and aligned action buttons.",
    antiSlopRules:
      "Avoid generic glowing blobs, multi-stop purple hero gradients, fake testimonial avatars or 'Acme Corp' boilerplate, and toolbars that overflow on narrow viewports.",
  },
  {
    id: "dark-studio",
    name: "Dark Studio",
    tagline: "Deep carbon, warm bone & electric amber",
    swatches: ["#0B0D12", "#F4F4F5", "#F59E0B"],
    typography:
      "Pair Space_Grotesk (sharp geometric display headings at -0.03em tracking) with Inter for crisp UI copy and JetBrains_Mono for timecodes and metadata via next/font/google. Enforce tabular-nums on durations and telemetry.",
    paletteGuidance:
      "Build on deep carbon (#0B0D12) with layered dark surfaces (#121620, #181D29), warm bone primary text (#F4F4F5), cool zinc secondary labels (#A1A1AA), subtle 1px hairlines (rgba(255,255,255,0.08)), and electric amber (#F59E0B) with emerald (#10B981) for active status accents.",
    layoutGuidance:
      "Favor hairline-separated panels, edge-aligned media/inspector rails, sticky high-contrast control bars, and clear focal breathing room around primary content.",
    antiSlopRules:
      "Zero neon purple/cyan outer glows, no low-contrast dark-gray text on black, no illegible frosted overlays, and no gratuitous animated aurora backgrounds.",
  },
  {
    id: "commerce",
    name: "Warm Commerce",
    tagline: "Alabaster, espresso & terracotta craft",
    swatches: ["#FDFBF7", "#1C1917", "#C2410C"],
    typography:
      "Pair Fraunces or Playfair_Display (warm editorial titles) with DM_Sans or Plus_Jakarta_Sans (clean variant selectors, product specs, and cart UI) via next/font/google. Always apply tabular-nums to prices, quantities, and totals.",
    paletteGuidance:
      "Anchor surfaces on warm alabaster (#FDFBF7) with soft sand frames (#F5F0E8 / #FFFFFF), espresso ink (#1C1917), warm stone secondary text (#78716C), subtle borders (#E7E2D8), and earthy terracotta (#C2410C) for primary purchase actions.",
    layoutGuidance:
      "Present curated product grids with clean aspect ratios (3:4 or 4:5), clear category/attribute filters, inline variant selectors, and a sticky summary or slide-over cart with instant quantity controls.",
    antiSlopRules:
      "Avoid cold generic template cards, rainbow gradient sale banners, broken external image URLs, and text crowded directly over busy visuals.",
  },
  {
    id: "dashboard",
    name: "Minimal Dashboard",
    tagline: "Cool slate, dense KPIs & emerald status",
    swatches: ["#F8FAFC", "#0F172A", "#059669"],
    typography:
      "Use Inter for compact UI hierarchy (12px uppercase tracking-wider muted labels above crisp KPI values) paired with JetBrains_Mono for IDs and exact telemetry via next/font/google. Enforce tabular-nums on every KPI, delta, chart axis, and table cell.",
    paletteGuidance:
      "Use a cool neutral canvas (#F8FAFC) beneath crisp white cards (#FFFFFF), charcoal ink (#0F172A), slate secondary labels (#64748B), hairline borders (#E2E8F0), and emerald (#059669) for healthy states alongside semantic amber/rose for alerts.",
    layoutGuidance:
      "Organize with a compact sidebar, sticky filter/range bar, aligned 3-4 column KPI strip, clean data visualization with legible labels, and a scannable table with search, status pills, and pagination.",
    antiSlopRules:
      "No oversized marketing hero banners inside a dashboard, no gradient fills behind metric cards, no misaligned figures lacking tabular-nums, and no cramped unreadably small charts.",
  },
  {
    id: "consumer",
    name: "Bold Consumer",
    tagline: "Bright surface, crisp ink & vivid coral",
    swatches: ["#FFFFFF", "#111827", "#E11D48"],
    typography:
      "Pair Outfit or Plus_Jakarta_Sans (confident bold display headings at -0.03em tracking) with Inter (friendly, readable body copy and UI labels) via next/font/google. Use tabular-nums on counts, ratings, and durations.",
    paletteGuidance:
      "Ground the experience on pure white (#FFFFFF) with clean tinted chips (#F9FAFB, #FFF1F2), deep ink (#111827), slate secondary copy (#4B5563), light borders (#E5E7EB), vivid coral (#E11D48) for primary actions, and crisp teal (#0D9488) for supportive accents.",
    layoutGuidance:
      "Use tactile rounded-2xl surfaces with crisp 1px borders, responsive content grids, fast category filter pills, and unmistakable primary action buttons that remain thumb-friendly on mobile.",
    antiSlopRules:
      "Avoid muddy multi-color gradients, generic purple SaaS clones, icon-only controls missing accessible labels, and horizontal overflow on 390px screens.",
  },
] as const;

export function isDesignPresetId(val: unknown): val is DesignPresetId {
  return (
    typeof val === "string" &&
    (DESIGN_PRESET_IDS as readonly string[]).includes(val)
  );
}

export function getDesignPreset(id?: string | null): DesignPreset {
  if (isDesignPresetId(id)) {
    const match = DESIGN_PRESETS.find((preset) => preset.id === id);
    if (match) return match;
  }
  return DESIGN_PRESETS.find((preset) => preset.id === "saas") ?? DESIGN_PRESETS[0];
}

export function formatDesignPresetPrompt(id?: string | null): string {
  if (!isDesignPresetId(id)) {
    return `<design_system preset="auto">
- Visual Direction: Choose one coherent, domain-appropriate palette (crisp dark ink on light surfaces by default, or deep carbon dark mode for media, audio, and developer tools).
- Typography: Load up to two Google Fonts via next/font/google with tight display tracking, clear scale hierarchy, and tabular-nums on numbers, prices, and timestamps.
- Surfaces & Borders: Use consistent spacing, clean 1px borders, and restrained elevation over heavy shadows or glassmorphism clutter.
- Anti-Slop: Avoid unprompted purple-indigo gradients, neon glows, decorative sparkles, and Lorem Ipsum boilerplate.
</design_system>`;
  }

  const preset = getDesignPreset(id);
  return `<design_system preset="${preset.id}" name="${preset.name}">
- Palette (${preset.swatches.join(" / ")}): ${preset.paletteGuidance}
- Typography: ${preset.typography}
- Layout & Hierarchy: ${preset.layoutGuidance}
- Anti-Slop Rules: ${preset.antiSlopRules}
</design_system>`;
}
