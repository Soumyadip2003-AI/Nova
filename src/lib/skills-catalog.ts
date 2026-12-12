export type BuiltInSkillCategory = "Design" | "Engineering" | "Security" | "Growth";

export type BuiltInSkill = {
  id: string;
  name: string;
  tagline: string;
  category: BuiltInSkillCategory;
  instructions: string;
};

export const CUSTOM_SKILL_PREFIX = "custom:";
export const MAX_PROJECT_SKILLS = 8;
export const MAX_CUSTOM_SKILL_CONTENT_CHARS = 12_000;
export const MAX_SKILLS_PROMPT_CHARS = 16_000;

export const BUILTIN_SKILLS: readonly BuiltInSkill[] = [
  {
    id: "builtin:frontend-craft",
    name: "Frontend Craft",
    tagline:
      "Intentional typography, visual rhythm, crisp borders, and zero boilerplate.",
    category: "Design",
    instructions: [
      "Enforce editorial-grade frontend craft across every page and component:",
      "- Establish clear typographic hierarchy (display headline scale, restrained body size, balanced measure, tabular numerals on metrics).",
      "- Create real visual rhythm using deliberate spacing, hairline borders, and subtle elevation instead of uniform card grids.",
      "- Avoid generic hero clichés, placeholder labels, and repetitive multi-card templates; tailor layout structure to the product domain.",
      "- Keep color restraint high: grounded neutrals, one intentional accent color, and readable contrast across light and dark surfaces.",
    ].join("\n"),
  },
  {
    id: "builtin:ui-motion",
    name: "UI Motion",
    tagline:
      "Snappy <250ms ease-out micro-interactions, tactile presses, and reduced-motion safety.",
    category: "Design",
    instructions: [
      "Apply disciplined, GPU-friendly UI motion:",
      "- Keep micro-interactions snappy (<250ms) with crisp ease-out timing (cubic-bezier(0.16, 1, 0.3, 1) or Tailwind duration-150/200 ease-out).",
      "- Give primary buttons and interactive pills a subtle tactile press (`active:scale-[0.97]`) and clean hover/focus transitions.",
      "- Animate strictly GPU-composited properties (`transform` and `opacity`)—never animate layout-thrashing width, height, or top/left.",
      "- Respect `@media (prefers-reduced-motion: reduce)` (`motion-reduce:transition-none motion-reduce:transform-none`).",
    ].join("\n"),
  },
  {
    id: "builtin:security-hardening",
    name: "Security Hardening",
    tagline:
      "Zod route validation, parameterized SQL, XSS/SSRF guards, and safe cookies.",
    category: "Security",
    instructions: [
      "Build with strict defense-in-depth security defaults:",
      "- Validate every API route body, query, and dynamic param with Zod before touching the database; return 400 on bad input.",
      "- Use parameterized SQL queries exclusively (`?` or `$1, $2`); never interpolate user input into SQL strings or shell commands.",
      "- Guard against XSS, open redirects (allow only relative `/` paths on callbacks), and SSRF (reject private/localhost URLs if fetching external URLs).",
      "- Store session tokens in `HttpOnly`, `SameSite=Lax`, `Path=/` cookies (`Secure` in production); never expose secrets, raw stack traces, or password hashes in API responses or client code.",
    ].join("\n"),
  },
  {
    id: "builtin:seo-copy",
    name: "SEO & Conversion Copy",
    tagline:
      "Plain-English headlines, zero AI buzzwords, complete metadata, and semantic HTML.",
    category: "Growth",
    instructions: [
      "Write sharp, human-sounding copy and solid technical SEO:",
      "- Use concrete, plain-English headlines and subheads that name the real user outcome—never use AI clichés ('revolutionize', 'unleash', 'elevate', 'seamless', 'next-gen').",
      "- Export proper Next.js `metadata` (`title`, `description`, `openGraph`) on pages with accurate, concise copy.",
      "- Structure every view with semantic landmarks (`<header>`, `<nav>`, `<main>`, `<article>`, `<footer>`) and a single clear `<h1>`.",
      "- Pair every CTA with clear value framing and zero fake testimonials or inflated claims.",
    ].join("\n"),
  },
  {
    id: "builtin:accessibility-aa",
    name: "Accessibility (WCAG AA)",
    tagline:
      "Keyboard navigation, focus-visible rings, semantic controls, and >=4.5:1 contrast.",
    category: "Engineering",
    instructions: [
      "Meet WCAG 2.1 AA accessibility standards out of the box:",
      "- Use native `<button>` for actions and `<a href>` / `<Link>` for navigation—never clickable `<div>` or `<span>` elements.",
      "- Ensure every interactive control is keyboard-focusable with a clear `focus-visible:ring-2` indicator and logical tab order.",
      "- Associate every form control with a visible `<label htmlFor>` (or `aria-label` when icon-only) and announce async errors/status via `role=\"alert\"` or `aria-live=\"polite\"`.",
      "- Maintain >= 4.5:1 text contrast (and >= 3:1 for large text/UI icons) across all states, including muted text and badges.",
    ].join("\n"),
  },
  {
    id: "builtin:api-validation",
    name: "Full-Stack API & Seed Data",
    tagline:
      "Typed REST JSON contracts, proper HTTP status codes, and idempotent seed data.",
    category: "Engineering",
    instructions: [
      "Deliver rock-solid full-stack APIs and realistic initial data:",
      "- Return typed JSON payloads with accurate HTTP status codes (`200` OK, `201` Created, `400` Validation Error, `404` Not Found, `409` Conflict).",
      "- Bootstrap schema and realistic, domain-authentic seed rows idempotently on first boot (only when empty) so the app feels alive immediately.",
      "- Wire client views to real API endpoints with explicit loading skeletons, empty states, inline error feedback, and post-mutation revalidation.",
      "- Ensure every date, currency, ID, and status badge stays consistent between backend schemas and UI components.",
    ].join("\n"),
  },
] as const;

const BUILTIN_SKILL_MAP = new Map<string, BuiltInSkill>(
  BUILTIN_SKILLS.map((skill) => [skill.id, skill]),
);

export function isBuiltInSkillId(id: string): boolean {
  return BUILTIN_SKILL_MAP.has(id);
}

export function getBuiltInSkill(id: string): BuiltInSkill | undefined {
  return BUILTIN_SKILL_MAP.get(id);
}

export function toSkillSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");

  return slug || "skill";
}

function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parses optional YAML frontmatter (`--- ... ---` with `name:` and `description:`)
 * from a pasted `SKILL.md` document and returns the trimmed instruction body.
 */
export function parseSkillMarkdown(raw: string): {
  name?: string;
  description?: string;
  content: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fmMatch = normalized.match(/^\uFEFF?\s*---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/);
  if (!fmMatch) {
    return { content: normalized.trim() };
  }

  const frontmatter = fmMatch[1];
  const body = (fmMatch[2] ?? "").trim();

  let name: string | undefined;
  let description: string | undefined;

  for (const line of frontmatter.split("\n")) {
    const match = line.match(/^\s*(name|description)\s*:\s*(.*)$/i);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const val = stripSurroundingQuotes(match[2]);
    if (!val) continue;
    if (key === "name" && !name) {
      name = val;
    } else if (key === "description" && !description) {
      description = val;
    }
  }

  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    content: body,
  };
}

function sanitizeSkillTagText(value: string): string {
  return value
    .replace(/<\/active_skills>/gi, "&lt;/active_skills&gt;")
    .replace(/<\/skill>/gi, "&lt;/skill&gt;");
}

function sanitizeSkillAttr(value: string): string {
  return value.replace(/["<>\r\n]+/g, " ").trim() || "Skill";
}

/**
 * Formats active project skills into an `<active_skills>...</active_skills>` block
 * bounded cleanly to `MAX_SKILLS_PROMPT_CHARS` without breaking closing tags.
 */
export function formatActiveSkillsPrompt(
  skills: Array<{ name: string; instructions: string }>,
): string {
  const cleanSkills = skills
    .map((skill) => ({
      name: sanitizeSkillAttr(skill.name),
      instructions: sanitizeSkillTagText(skill.instructions.trim()),
    }))
    .filter((skill) => skill.instructions.length > 0);

  if (cleanSkills.length === 0) {
    return "";
  }

  const header =
    "<active_skills>\nFollow these active project skills carefully when designing and building the application:\n";
  const footer = "\n</active_skills>";

  let result = header;
  let includedCount = 0;

  for (const skill of cleanSkills) {
    const openTag = `\n<skill name="${skill.name}">\n`;
    const closeTag = "\n</skill>";
    const fullBlock = `${openTag}${skill.instructions}${closeTag}`;
    const remaining = MAX_SKILLS_PROMPT_CHARS - result.length - footer.length;

    if (fullBlock.length <= remaining) {
      result += fullBlock;
      includedCount++;
      continue;
    }

    const truncationSuffix = "\n[truncated]";
    const overhead = openTag.length + truncationSuffix.length + closeTag.length;
    const availableBody = remaining - overhead;
    if (availableBody >= 40) {
      result += `${openTag}${skill.instructions.slice(0, availableBody).trimEnd()}${truncationSuffix}${closeTag}`;
      includedCount++;
    }
    break;
  }

  if (includedCount === 0) {
    return "";
  }

  return `${result}${footer}`;
}
