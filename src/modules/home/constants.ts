import type { DesignPresetId } from "@/lib/design-presets";

export interface ProjectTemplate {
  readonly emoji: string;
  readonly title: string;
  readonly prompt: string;
  readonly preset: DesignPresetId;
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    emoji: "🎬",
    title: "Build a Netflix clone",
    preset: "dark-studio",
    prompt:
      "Build a cinema streaming homepage with a featured premiere hero, genre filter pills, curated horizontal media rows, My List toggling, live search, and a detail modal showing synopsis, cast, runtime, and trailer preview state using realistic film data and local state.",
  },
  {
    emoji: "📦",
    title: "Build an admin dashboard",
    preset: "dashboard",
    prompt:
      "Create an operations and revenue dashboard with a collapsible sidebar, 4-card KPI strip using tabular numerals and period deltas, an interactive Recharts trend chart, and a searchable, filterable, paginated orders table using realistic data and local state.",
  },
  {
    emoji: "📋",
    title: "Build a kanban board",
    preset: "saas",
    prompt:
      "Build a collaborative kanban board with native HTML5 drag-and-drop across Backlog, In Progress, Review, and Done columns, accessible column-move buttons, priority badges, assignee tags, search filtering, and adding, editing, or deleting tasks with local state.",
  },
  {
    emoji: "🗂️",
    title: "Build a file manager",
    preset: "saas",
    prompt:
      "Build a cloud workspace file manager with folder tree navigation, breadcrumb trail, grid and table view toggle, sort and search filters, a file details inspector, and actions to create folders, rename, star, or delete items using realistic workspace files and local state.",
  },
  {
    emoji: "📺",
    title: "Build a YouTube clone",
    preset: "consumer",
    prompt:
      "Build a video discovery homepage with a category filter bar, responsive video cards showing channel metadata and durations, live search, watch-later queue toggling, and an interactive watch modal with comments and up-next recommendations using local state.",
  },
  {
    emoji: "🛍️",
    title: "Build a store page",
    preset: "commerce",
    prompt:
      "Build an editorial storefront with category and price filters, product cards with color and size variant selection, wishlist toggling, and a sticky summary or slide-over shopping bag drawer with live item quantities and subtotal calculation using local state.",
  },
  {
    emoji: "🏡",
    title: "Build an Airbnb clone",
    preset: "editorial",
    prompt:
      "Build a boutique stays discovery marketplace with category filters, guest and price controls, saved favorites, and an interactive stay detail modal with amenity highlights and nightly breakdown calculator using curated property data and local state.",
  },
  {
    emoji: "🎵",
    title: "Build a Spotify clone",
    preset: "dark-studio",
    prompt:
      "Build a music streaming studio with a playlist sidebar, album tracklist with tabular durations, liked-songs filtering, queue drawer, and a sticky bottom playback bar with play/pause, shuffle, repeat, progress scrubbing, and volume controls using local state.",
  },
] as const;
