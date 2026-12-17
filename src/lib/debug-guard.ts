/**
 * Fail-closed guard for operational/debug routes.
 * Debug routes are disabled in production, Vercel preview, and by default in
 * local development unless NOVA_ENABLE_DEBUG_ROUTES=true is explicitly set.
 */
export function isDebugRouteEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV !== "development") return false;
  if (env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview") return false;
  return env.NOVA_ENABLE_DEBUG_ROUTES === "true";
}
