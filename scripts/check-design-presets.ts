import assert from "node:assert/strict";
import {
  DESIGN_PRESETS,
  DESIGN_PRESET_IDS,
  formatDesignPresetPrompt,
  getDesignPreset,
  isDesignPresetId,
} from "../src/lib/design-presets";
import {
  buildSystemPrompt,
  FRAGMENT_TITLE_PROMPT,
  PROMPT,
  RESPONSE_PROMPT,
} from "../src/prompt";
import { PROJECT_TEMPLATES } from "../src/modules/home/constants";

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

// 1. All 6 presets exist with 3 valid hex color swatches and full guidance fields
assert.equal(DESIGN_PRESET_IDS.length, 6);
assert.equal(DESIGN_PRESETS.length, 6);
assert.deepEqual(
  DESIGN_PRESETS.map((p) => p.id),
  [...DESIGN_PRESET_IDS],
);

for (const preset of DESIGN_PRESETS) {
  assert.ok(preset.name.trim().length > 0, `${preset.id} has name`);
  assert.ok(preset.tagline.trim().length > 0, `${preset.id} has tagline`);
  assert.equal(preset.swatches.length, 3, `${preset.id} has 3 swatches`);
  for (const hex of preset.swatches) {
    assert.match(hex, HEX_COLOR_RE, `${preset.id} swatch ${hex} is valid hex`);
  }
  assert.ok(preset.typography.trim().length > 20, `${preset.id} has typography`);
  assert.ok(preset.paletteGuidance.trim().length > 20, `${preset.id} has paletteGuidance`);
  assert.ok(preset.layoutGuidance.trim().length > 20, `${preset.id} has layoutGuidance`);
  assert.ok(preset.antiSlopRules.trim().length > 20, `${preset.id} has antiSlopRules`);
}

// 2. Type guard & safe fallback behavior
assert.equal(isDesignPresetId("editorial"), true);
assert.equal(isDesignPresetId("dark-studio"), true);
assert.equal(isDesignPresetId("unknown"), false);
assert.equal(isDesignPresetId(null), false);
assert.equal(isDesignPresetId(undefined), false);
assert.equal(isDesignPresetId(123), false);

assert.equal(getDesignPreset(null).id, "saas");
assert.equal(getDesignPreset(undefined).id, "saas");
assert.equal(getDesignPreset("unknown").id, "saas");
assert.equal(getDesignPreset("editorial").id, "editorial");

// 3. Prompt exports & buildSystemPrompt preset + anti-slop rules
assert.ok(PROMPT.length > 100);
assert.ok(RESPONSE_PROMPT.length > 20);
assert.ok(FRAGMENT_TITLE_PROMPT.length > 20);

const editorialPrompt = buildSystemPrompt({ designPreset: "editorial" });
const editorialPreset = getDesignPreset("editorial");
assert.ok(editorialPrompt.includes(PROMPT.trim()));
assert.ok(editorialPrompt.includes("<design_system preset=\"editorial\" name=\"Editorial Ink\">"));
assert.ok(editorialPrompt.includes(editorialPreset.swatches[0]));
assert.ok(editorialPrompt.includes("Playfair_Display"));
assert.ok(editorialPrompt.includes(editorialPreset.antiSlopRules));
assert.ok(editorialPrompt.includes("tabular-nums"));

const defaultDirective = formatDesignPresetPrompt(null);
assert.ok(defaultDirective.includes("<design_system preset=\"auto\">"));
assert.ok(buildSystemPrompt().includes(defaultDirective));

// 4. Backend blueprint appends cleanly after main prompt & design system
const withBlueprint = buildSystemPrompt({
  designPreset: "saas",
  backendBlueprint: "TEST_BLUEPRINT",
});
assert.ok(withBlueprint.endsWith("TEST_BLUEPRINT"));
assert.ok(
  withBlueprint.indexOf("TEST_BLUEPRINT") > withBlueprint.indexOf("<design_system"),
  "backendBlueprint is appended after design_system",
);

const blankBlueprint = buildSystemPrompt({ backendBlueprint: "   " });
assert.equal(blankBlueprint, buildSystemPrompt());

// 5. Templates validation
assert.equal(PROJECT_TEMPLATES.length, 8);
for (const template of PROJECT_TEMPLATES) {
  assert.ok(
    isDesignPresetId(template.preset),
    `template "${template.title}" has valid preset "${template.preset}"`,
  );
  assert.ok(
    !template.prompt.toLowerCase().includes("react-beautiful-dnd"),
    `template "${template.title}" does not mention react-beautiful-dnd`,
  );
}

console.log("design-presets self-check: ok");
