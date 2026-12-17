import { logger } from "./logger";

export class ServiceTimeoutError extends Error {
  readonly service: string;
  readonly operation: string;
  readonly timeoutMs: number;

  constructor(service: string, operation: string, timeoutMs: number) {
    super(`${service}.${operation} timed out after ${timeoutMs}ms`);
    this.name = "ServiceTimeoutError";
    this.service = service;
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

export interface RetryOptions {
  service: string;
  operation: string;
  timeoutMs: number;
  retries?: number;
  baseDelayMs?: number;
  isRetryable?: (error: unknown) => boolean;
}

export function isDefaultRetryableError(error: unknown): boolean {
  if (error instanceof ServiceTimeoutError) return true;
  if (error && typeof error === "object") {
    const status = (error as { status?: number; statusCode?: number }).status ??
      (error as { statusCode?: number }).statusCode;
    if (typeof status === "number") {
      return status === 408 || status === 429 || (status >= 500 && status <= 599);
    }
    const code = (error as { code?: string }).code;
    if (code && ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED"].includes(code)) {
      return true;
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an external-service call with a hard per-attempt timeout,
 * exponential backoff retries for transient failures, and structured logging.
 */
export async function withTimeoutAndRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const maxRetries = Math.max(0, options.retries ?? 2);
  const baseDelayMs = Math.max(10, options.baseDelayMs ?? 250);
  const checkRetryable = options.isRetryable ?? isDefaultRetryableError;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(attempt),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ServiceTimeoutError(options.service, options.operation, options.timeoutMs)),
            options.timeoutMs,
          );
        }),
      ]);
      if (attempt > 1) {
        logger.info("external_service.recovered", {
          service: options.service,
          operation: options.operation,
          attempt,
          durationMs: Date.now() - startedAt,
        });
      }
      return result;
    } catch (error) {
      lastError = error;
      const canRetry = attempt <= maxRetries && checkRetryable(error);
      logger.warn("external_service.attempt_failed", {
        service: options.service,
        operation: options.operation,
        attempt,
        willRetry: canRetry,
        durationMs: Date.now() - startedAt,
        error,
      });
      if (!canRetry) break;
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      await sleep(delayMs);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  logger.error("external_service.failed", {
    service: options.service,
    operation: options.operation,
    attempts: maxRetries + 1,
    error: lastError,
  });
  throw lastError;
}
