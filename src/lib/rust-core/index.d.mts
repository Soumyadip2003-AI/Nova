export type RustDiffLine = {
  type: "context" | "add" | "remove";
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type RustFileKind = "image" | "recording" | "pdf" | "text" | "unsupported";

export type RustDetectionResult = {
  isQuestion: boolean;
  confidence: number;
  matchedPattern?: string;
};

export type RustPageSummary = {
  title: string;
  description: string;
  themeColor: string;
  colours: string[];
  fonts: string[];
  headings: string[];
  nav: string[];
  text: string;
};

export interface NovaRustBridge {
  diffLines(before: string, after: string): RustDiffLine[];
  isBlockedIpAddress(ip: string): boolean;
  isPrivateIp(ip: string): boolean;
  isFetchableUrl(raw: string): boolean;
  validateMcpServerUrl(
    raw: string,
  ): { ok: true; url: string } | { ok: false; error: string };
  sanitizeMcpServerName(name: string): string;
  parseAuthHeaderInput(
    raw: string,
  ): { ok: true; headers: Record<string, string> } | { ok: false; error: string };
  sanitizeMcpToolName(
    serverSlug: string,
    rawToolName: string,
    usedNames?: Set<string>,
  ): string;
  collectHeaderSecrets(headers?: Record<string, string>): string[];
  truncateMcpOutput(raw: string, maxChars?: number): string;
  redactSecrets(input: string): string;
  redactSecretTokens(message: string, secrets?: string[]): string;
  isEnvFilePath(filePath: string): boolean;
  stripEnvFiles(files: Record<string, string>): Record<string, string>;
  normalizeAllowedPullPath(rawPath: string): string | null;
  sanitizePulledFiles(
    entries: Array<{ path: string; content: string }>,
  ): { files: Record<string, string>; skipped: number };
  fileKind(type: string, name: string): RustFileKind;
  uploadType(kind: RustFileKind, type: string, name: string): string;
  detectQuestionOrCode(input: string): RustDetectionResult;
  isDefinitelyQuestion(input: string): boolean;
  summarizePage(html: string, css?: string[]): RustPageSummary;
}

export function rustNovaCoreVersion(): string;
export function rustDiffLines(before: string, after: string): RustDiffLine[];
export function rustIsBlockedIpAddress(ip: string): boolean;
export function rustIsPrivateIp(ip: string): boolean;
export function rustIsFetchableUrl(raw: string): boolean;
export function rustValidateMcpServerUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string };
export function rustSanitizeMcpServerName(name: string): string;
export function rustParseAuthHeaderInput(
  raw: string,
): { ok: true; headers: Record<string, string> } | { ok: false; error: string };
export function rustSanitizeMcpToolName(
  serverSlug: string,
  rawToolName: string,
  usedNames?: Set<string>,
): string;
export function rustCollectHeaderSecrets(headers?: Record<string, string>): string[];
export function rustTruncateMcpOutput(raw: string, maxChars?: number): string;
export function rustRedactSecrets(input: string): string;
export function rustRedactSecretTokens(message: string, secrets?: string[]): string;
export function rustIsEnvFilePath(filePath: string): boolean;
export function rustStripEnvFiles(files: Record<string, string>): Record<string, string>;
export function rustNormalizeAllowedPullPath(rawPath: string): string | null;
export function rustSanitizePulledFiles(
  entries: Array<{ path: string; content: string }>,
): { files: Record<string, string>; skipped: number };
export function rustFileKind(type: string, name: string): RustFileKind;
export function rustUploadType(kind: RustFileKind, type: string, name: string): string;
export function rustDetectQuestionOrCode(input: string): RustDetectionResult;
export function rustIsDefinitelyQuestion(input: string): boolean;
export function rustSummarizePage(html: string, css?: string[]): RustPageSummary;
