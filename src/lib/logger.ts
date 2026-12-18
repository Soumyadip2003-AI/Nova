export type LogLevel = "info" | "warn" | "error";

export interface LogContext {
  service?: string;
  operation?: string;
  requestId?: string;
  userId?: string;
  projectId?: string;
  durationMs?: number;
  [key: string]: unknown;
}

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]"],
  [/\b(sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,})\b/g, "[REDACTED_KEY]"],
  [/\b(gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,})\b/g, "[REDACTED_TOKEN]"],
  [/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_KEY]"],
  [/\b(e2b_[A-Za-z0-9_-]{12,})\b/g, "[REDACTED_KEY]"],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi, "$1[REDACTED]$3"],
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (typeof value === "string") return redactSecrets(value);
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSecrets(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (/secret|token|password|api[-_]?key|authorization|cookie/i.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeValue(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function emit(level: LogLevel, event: string, context: LogContext = {}) {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event: redactSecrets(event),
    env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    ...(sanitizeValue(context) as Record<string, unknown>),
  };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (event: string, context?: LogContext) => emit("info", event, context),
  warn: (event: string, context?: LogContext) => emit("warn", event, context),
  error: (event: string, context?: LogContext) => emit("error", event, context),
};

/**
 * Structured error reporter: always emits a redacted structured error log and,
 * when ERROR_REPORTING_WEBHOOK_URL is configured, posts a non-blocking alert.
 */
export async function reportError(
  event: string,
  error: unknown,
  context: LogContext = {},
): Promise<void> {
  const errObj =
    error instanceof Error
      ? { name: error.name, message: redactSecrets(error.message) }
      : { message: redactSecrets(String(error)) };

  emit("error", event, { ...context, error: errObj });

  const webhook = process.env.ERROR_REPORTING_WEBHOOK_URL?.trim();
  if (!webhook || !/^https:\/\//i.test(webhook)) return;

  try {
    await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        timestamp: new Date().toISOString(),
        app: "nova",
        env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
        event: redactSecrets(event),
        error: errObj,
        context: sanitizeValue(context),
      }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
  } catch {
    // Error reporting must never cascade or mask the primary failure.
  }
}
