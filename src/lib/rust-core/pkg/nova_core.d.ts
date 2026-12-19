/* tslint:disable */
/* eslint-disable */

export function collect_header_secrets_json(headers_json: string): string;

export function detect_question_or_code_json(input: string): string;

export function diff_lines_json(before: string, after: string): string;

export function file_kind(mime_type: string, name: string): string;

export function is_blocked_ip_address(ip: string): boolean;

export function is_definitely_question(input: string): boolean;

export function is_env_file_path(file_path: string): boolean;

export function is_fetchable_url(raw: string): boolean;

export function is_private_ip(ip: string): boolean;

export function normalize_allowed_pull_path(raw_path: string): string | undefined;

export function nova_core_version(): string;

export function parse_auth_header_input_json(raw: string): string;

export function redact_secret_tokens_json(message: string, secrets_json: string): string;

export function redact_secrets(input: string): string;

export function sanitize_mcp_server_name(name: string): string;

export function sanitize_mcp_tool_name(server_slug: string, raw_tool_name: string, used_names_json?: string | null): string;

export function sanitize_pulled_files_json(entries_json: string): string;

export function strip_env_files_json(files_json: string): string;

export function summarize_page_json(html: string, css_json: string): string;

export function truncate_mcp_output(raw: string, max_chars: number): string;

export function upload_type(kind: string, mime_type: string, name: string): string;

export function validate_mcp_server_url_json(raw: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly collect_header_secrets_json: (a: number, b: number) => [number, number];
    readonly detect_question_or_code_json: (a: number, b: number) => [number, number];
    readonly diff_lines_json: (a: number, b: number, c: number, d: number) => [number, number];
    readonly file_kind: (a: number, b: number, c: number, d: number) => [number, number];
    readonly is_blocked_ip_address: (a: number, b: number) => number;
    readonly is_definitely_question: (a: number, b: number) => number;
    readonly is_env_file_path: (a: number, b: number) => number;
    readonly is_fetchable_url: (a: number, b: number) => number;
    readonly is_private_ip: (a: number, b: number) => number;
    readonly normalize_allowed_pull_path: (a: number, b: number) => [number, number];
    readonly nova_core_version: () => [number, number];
    readonly parse_auth_header_input_json: (a: number, b: number) => [number, number];
    readonly redact_secret_tokens_json: (a: number, b: number, c: number, d: number) => [number, number];
    readonly redact_secrets: (a: number, b: number) => [number, number];
    readonly sanitize_mcp_server_name: (a: number, b: number) => [number, number];
    readonly sanitize_mcp_tool_name: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly sanitize_pulled_files_json: (a: number, b: number) => [number, number];
    readonly strip_env_files_json: (a: number, b: number) => [number, number];
    readonly summarize_page_json: (a: number, b: number, c: number, d: number) => [number, number];
    readonly truncate_mcp_output: (a: number, b: number, c: number) => [number, number];
    readonly upload_type: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly validate_mcp_server_url_json: (a: number, b: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
