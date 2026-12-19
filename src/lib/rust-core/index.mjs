import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as wasm from "./pkg/nova_core.js";

let initialized = false;

function ensureInitialized() {
  if (initialized) return;
  const candidates = [
    resolve(process.cwd(), "src/lib/rust-core/pkg/nova_core_bg.wasm"),
  ];
  try {
    candidates.push(fileURLToPath(new URL("./pkg/nova_core_bg.wasm", import.meta.url)));
  } catch {
    // Bundled environments may not have a file: import.meta.url; process.cwd() covers Vercel & standalone.
  }

  let bytes;
  for (const candidate of candidates) {
    try {
      bytes = readFileSync(candidate);
      break;
    } catch {
      // Try next candidate path.
    }
  }
  if (!bytes) {
    throw new Error("Could not locate compiled Nova Rust WASM binary (nova_core_bg.wasm).");
  }
  wasm.initSync({ module: bytes });
  initialized = true;
}

export function rustNovaCoreVersion() {
  ensureInitialized();
  return wasm.nova_core_version();
}

export function rustDiffLines(before, after) {
  ensureInitialized();
  return JSON.parse(wasm.diff_lines_json(before, after));
}

export function rustIsBlockedIpAddress(ip) {
  ensureInitialized();
  return wasm.is_blocked_ip_address(ip);
}

export function rustIsPrivateIp(ip) {
  ensureInitialized();
  return wasm.is_private_ip(ip);
}

export function rustIsFetchableUrl(raw) {
  ensureInitialized();
  return wasm.is_fetchable_url(raw);
}

export function rustValidateMcpServerUrl(raw) {
  ensureInitialized();
  return JSON.parse(wasm.validate_mcp_server_url_json(raw));
}

export function rustSanitizeMcpServerName(name) {
  ensureInitialized();
  return wasm.sanitize_mcp_server_name(name);
}

export function rustParseAuthHeaderInput(raw) {
  ensureInitialized();
  return JSON.parse(wasm.parse_auth_header_input_json(raw));
}

export function rustSanitizeMcpToolName(serverSlug, rawToolName, usedNames) {
  ensureInitialized();
  const usedJson = usedNames ? JSON.stringify([...usedNames]) : undefined;
  const name = wasm.sanitize_mcp_tool_name(serverSlug, rawToolName, usedJson);
  if (usedNames) {
    usedNames.add(name);
  }
  return name;
}

export function rustCollectHeaderSecrets(headers) {
  if (!headers) return [];
  ensureInitialized();
  return JSON.parse(wasm.collect_header_secrets_json(JSON.stringify(headers)));
}

export function rustTruncateMcpOutput(raw, maxChars = 20_000) {
  ensureInitialized();
  return wasm.truncate_mcp_output(raw, maxChars);
}

export function rustRedactSecrets(input) {
  ensureInitialized();
  return wasm.redact_secrets(input);
}

export function rustRedactSecretTokens(message, secrets = []) {
  ensureInitialized();
  return wasm.redact_secret_tokens_json(message, JSON.stringify(secrets));
}

export function rustIsEnvFilePath(filePath) {
  ensureInitialized();
  return wasm.is_env_file_path(filePath);
}

export function rustStripEnvFiles(files) {
  ensureInitialized();
  return JSON.parse(wasm.strip_env_files_json(JSON.stringify(files)));
}

export function rustNormalizeAllowedPullPath(rawPath) {
  ensureInitialized();
  return wasm.normalize_allowed_pull_path(rawPath) ?? null;
}

export function rustSanitizePulledFiles(entries) {
  ensureInitialized();
  const safeEntries = entries.map((e) => ({
    path: e && typeof e.path === "string" ? e.path : null,
    content: e && typeof e.content === "string" ? e.content : null,
  }));
  return JSON.parse(wasm.sanitize_pulled_files_json(JSON.stringify(safeEntries)));
}

export function rustFileKind(type, name) {
  ensureInitialized();
  return wasm.file_kind(type, name);
}

export function rustUploadType(kind, type, name) {
  ensureInitialized();
  return wasm.upload_type(kind, type, name);
}

export function rustDetectQuestionOrCode(input) {
  ensureInitialized();
  return JSON.parse(wasm.detect_question_or_code_json(input));
}

export function rustIsDefinitelyQuestion(input) {
  ensureInitialized();
  return wasm.is_definitely_question(input);
}

export function rustSummarizePage(html, css = []) {
  ensureInitialized();
  return JSON.parse(wasm.summarize_page_json(html, JSON.stringify(css)));
}

// Register server-side Rust bridge so shared client/server helpers delegate to WASM
// on Node.js without pulling node:fs into browser bundles.
globalThis.__novaRustCore = {
  diffLines: rustDiffLines,
  isBlockedIpAddress: rustIsBlockedIpAddress,
  isPrivateIp: rustIsPrivateIp,
  isFetchableUrl: rustIsFetchableUrl,
  validateMcpServerUrl: rustValidateMcpServerUrl,
  sanitizeMcpServerName: rustSanitizeMcpServerName,
  parseAuthHeaderInput: rustParseAuthHeaderInput,
  sanitizeMcpToolName: rustSanitizeMcpToolName,
  collectHeaderSecrets: rustCollectHeaderSecrets,
  truncateMcpOutput: rustTruncateMcpOutput,
  redactSecrets: rustRedactSecrets,
  redactSecretTokens: rustRedactSecretTokens,
  isEnvFilePath: rustIsEnvFilePath,
  stripEnvFiles: rustStripEnvFiles,
  normalizeAllowedPullPath: rustNormalizeAllowedPullPath,
  sanitizePulledFiles: rustSanitizePulledFiles,
  fileKind: rustFileKind,
  uploadType: rustUploadType,
  detectQuestionOrCode: rustDetectQuestionOrCode,
  isDefinitelyQuestion: rustIsDefinitelyQuestion,
  summarizePage: rustSummarizePage,
};
