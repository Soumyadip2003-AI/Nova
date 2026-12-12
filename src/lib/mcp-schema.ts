import { z } from "zod";

const MAX_SCHEMA_DEPTH = 6;
const MAX_PROPERTIES_PER_OBJECT = 50;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function attachDescription(
  schema: z.ZodTypeAny,
  raw: Record<string, unknown>,
): z.ZodTypeAny {
  if (typeof raw.description === "string" && raw.description.trim()) {
    return schema.describe(raw.description.trim().slice(0, 500));
  }
  return schema;
}

function convertSchemaNode(raw: unknown, depth: number): z.ZodTypeAny {
  if (!isPlainObject(raw) || depth > MAX_SCHEMA_DEPTH) {
    return z.unknown();
  }

  let nullable = false;
  let effectiveType: string | undefined;

  if (typeof raw.type === "string") {
    effectiveType = raw.type;
  } else if (Array.isArray(raw.type)) {
    const types = raw.type.filter((t): t is string => typeof t === "string");
    nullable = types.includes("null");
    effectiveType = types.find((t) => t !== "null");
  }

  const unionSource = Array.isArray(raw.anyOf)
    ? raw.anyOf
    : Array.isArray(raw.oneOf)
      ? raw.oneOf
      : null;

  if (unionSource && !effectiveType) {
    const nonNullVariants: z.ZodTypeAny[] = [];
    for (const branch of unionSource) {
      if (isPlainObject(branch) && branch.type === "null") {
        nullable = true;
        continue;
      }
      nonNullVariants.push(convertSchemaNode(branch, depth + 1));
      if (nonNullVariants.length >= 6) break;
    }

    let unionSchema: z.ZodTypeAny;
    if (nonNullVariants.length === 0) {
      unionSchema = z.unknown();
    } else if (nonNullVariants.length === 1) {
      unionSchema = nonNullVariants[0];
    } else {
      unionSchema = z.union(
        nonNullVariants as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]],
      );
    }
    return attachDescription(nullable ? unionSchema.nullable() : unionSchema, raw);
  }

  if (
    typeof raw.const === "string" ||
    typeof raw.const === "number" ||
    typeof raw.const === "boolean"
  ) {
    const literalSchema = z.literal(raw.const);
    return attachDescription(nullable ? literalSchema.nullable() : literalSchema, raw);
  }

  if (Array.isArray(raw.enum) && raw.enum.length > 0) {
    const stringChoices = raw.enum.filter((v): v is string => typeof v === "string");
    if (stringChoices.length === raw.enum.length && stringChoices.length >= 1) {
      const enumSchema = z.enum(stringChoices as [string, ...string[]]);
      return attachDescription(nullable ? enumSchema.nullable() : enumSchema, raw);
    }
    const primitiveLiterals: z.ZodTypeAny[] = raw.enum
      .filter(
        (v): v is string | number | boolean =>
          typeof v === "string" || typeof v === "number" || typeof v === "boolean",
      )
      .slice(0, 20)
      .map((v) => z.literal(v));
    if (primitiveLiterals.length === 1) {
      return attachDescription(
        nullable ? primitiveLiterals[0].nullable() : primitiveLiterals[0],
        raw,
      );
    }
    if (primitiveLiterals.length >= 2) {
      const enumUnion = z.union(
        primitiveLiterals as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]],
      );
      return attachDescription(nullable ? enumUnion.nullable() : enumUnion, raw);
    }
  }

  let base: z.ZodTypeAny;
  if (effectiveType === "string") {
    base = z.string();
  } else if (effectiveType === "integer") {
    base = z.number().int();
  } else if (effectiveType === "number") {
    base = z.number();
  } else if (effectiveType === "boolean") {
    base = z.boolean();
  } else if (effectiveType === "array") {
    base = z.array(convertSchemaNode(raw.items, depth + 1));
  } else if (effectiveType === "object" || isPlainObject(raw.properties)) {
    base = convertObjectSchema(raw, depth + 1);
  } else if (effectiveType === "null") {
    base = z.null();
  } else {
    base = z.unknown();
  }

  return attachDescription(nullable ? base.nullable() : base, raw);
}

function convertObjectSchema(
  raw: Record<string, unknown>,
  depth: number,
): z.ZodTypeAny {
  if (!isPlainObject(raw.properties) || depth > MAX_SCHEMA_DEPTH) {
    return depth === 0 ? z.object({}) : z.record(z.string(), z.unknown());
  }

  const entries = Object.entries(raw.properties).slice(0, MAX_PROPERTIES_PER_OBJECT);
  if (entries.length === 0) {
    return z.object({});
  }

  const requiredSet = new Set(
    Array.isArray(raw.required)
      ? raw.required.filter((item): item is string => typeof item === "string")
      : [],
  );

  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, propSchema] of entries) {
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    const converted = convertSchemaNode(propSchema, depth);
    shape[key] = requiredSet.has(key) ? converted : converted.optional();
  }

  return z.object(shape);
}

/**
 * Converts an MCP tool JSON Schema (`inputSchema`) into a native Zod v4 object schema
 * compatible with OpenAI, Anthropic, and Gemini tool declarations.
 */
export function jsonSchemaToZodV4(rawSchema: unknown): z.ZodObject<Record<string, z.ZodTypeAny>> {
  try {
    if (!isPlainObject(rawSchema)) {
      return z.object({});
    }
    const converted = convertObjectSchema(rawSchema, 0);
    if (converted instanceof z.ZodObject) {
      return converted as z.ZodObject<Record<string, z.ZodTypeAny>>;
    }
    return z.object({});
  } catch {
    return z.object({});
  }
}
