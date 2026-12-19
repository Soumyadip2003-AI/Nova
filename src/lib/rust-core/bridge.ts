import type { NovaRustBridge } from "./index.d.mts";

/**
 * Returns the server-side Rust WASM bridge when initialized on Node.js
 * (via `src/instrumentation.ts` or `@/lib/rust-core/index.mjs`), or `undefined`
 * in browser bundles so client chunks stay free of `node:fs` and WASM.
 */
export function getNovaRustBridge(): NovaRustBridge | undefined {
  return (globalThis as { __novaRustCore?: NovaRustBridge }).__novaRustCore;
}
