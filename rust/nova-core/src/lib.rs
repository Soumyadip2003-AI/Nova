mod diff;
mod files;
mod html;
mod intent;
mod redact;
mod ssrf;

use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn nova_core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn diff_lines_json(before: &str, after: &str) -> String {
    serde_json::to_string(&diff::diff_lines(before, after)).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn is_blocked_ip_address(ip: &str) -> bool {
    ssrf::is_blocked_ip_address(ip)
}

#[wasm_bindgen]
pub fn is_private_ip(ip: &str) -> bool {
    ssrf::is_private_ip(ip)
}

#[wasm_bindgen]
pub fn is_fetchable_url(raw: &str) -> bool {
    ssrf::is_fetchable_url(raw)
}

#[wasm_bindgen]
pub fn validate_mcp_server_url_json(raw: &str) -> String {
    serde_json::to_string(&ssrf::validate_mcp_server_url(raw))
        .unwrap_or_else(|_| r#"{"ok":false,"error":"Invalid URL."}"#.into())
}

#[wasm_bindgen]
pub fn sanitize_mcp_server_name(name: &str) -> String {
    ssrf::sanitize_mcp_server_name(name)
}

#[wasm_bindgen]
pub fn parse_auth_header_input_json(raw: &str) -> String {
    serde_json::to_string(&ssrf::parse_auth_header_input(raw))
        .unwrap_or_else(|_| r#"{"ok":false,"error":"Invalid auth header."}"#.into())
}

#[wasm_bindgen]
pub fn sanitize_mcp_tool_name(
    server_slug: &str,
    raw_tool_name: &str,
    used_names_json: Option<String>,
) -> String {
    let used: Option<Vec<String>> = used_names_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok());
    ssrf::sanitize_mcp_tool_name(server_slug, raw_tool_name, used.as_deref())
}

#[wasm_bindgen]
pub fn collect_header_secrets_json(headers_json: &str) -> String {
    let map: BTreeMap<String, String> = serde_json::from_str(headers_json).unwrap_or_default();
    serde_json::to_string(&ssrf::collect_header_secrets(&map)).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn truncate_mcp_output(raw: &str, max_chars: usize) -> String {
    ssrf::truncate_mcp_output(raw, max_chars)
}

#[wasm_bindgen]
pub fn redact_secrets(input: &str) -> String {
    redact::redact_secrets(input)
}

#[wasm_bindgen]
pub fn redact_secret_tokens_json(message: &str, secrets_json: &str) -> String {
    let secrets: Vec<String> = serde_json::from_str(secrets_json).unwrap_or_default();
    redact::redact_secret_tokens(message, &secrets)
}

#[wasm_bindgen]
pub fn is_env_file_path(file_path: &str) -> bool {
    files::is_env_file_path(file_path)
}

#[wasm_bindgen]
pub fn strip_env_files_json(files_json: &str) -> String {
    let map: BTreeMap<String, String> = serde_json::from_str(files_json).unwrap_or_default();
    serde_json::to_string(&files::strip_env_files(map)).unwrap_or_else(|_| "{}".into())
}

#[wasm_bindgen]
pub fn normalize_allowed_pull_path(raw_path: &str) -> Option<String> {
    files::normalize_allowed_pull_path(raw_path)
}

#[wasm_bindgen]
pub fn sanitize_pulled_files_json(entries_json: &str) -> String {
    let entries: Vec<files::PullFileEntry> = serde_json::from_str(entries_json).unwrap_or_default();
    serde_json::to_string(&files::sanitize_pulled_files(entries))
        .unwrap_or_else(|_| r#"{"files":{},"skipped":0}"#.into())
}

#[wasm_bindgen]
pub fn file_kind(mime_type: &str, name: &str) -> String {
    files::file_kind(mime_type, name).to_string()
}

#[wasm_bindgen]
pub fn upload_type(kind: &str, mime_type: &str, name: &str) -> String {
    files::upload_type(kind, mime_type, name)
}

#[wasm_bindgen]
pub fn detect_question_or_code_json(input: &str) -> String {
    serde_json::to_string(&intent::detect_question_or_code(input))
        .unwrap_or_else(|_| r#"{"isQuestion":false,"confidence":0.5,"matchedPattern":"default"}"#.into())
}

#[wasm_bindgen]
pub fn is_definitely_question(input: &str) -> bool {
    intent::is_definitely_question(input)
}

#[wasm_bindgen]
pub fn summarize_page_json(html: &str, css_json: &str) -> String {
    let css: Vec<String> = serde_json::from_str(css_json).unwrap_or_default();
    serde_json::to_string(&html::summarize_page(html, &css)).unwrap_or_else(|_| "{}".into())
}
