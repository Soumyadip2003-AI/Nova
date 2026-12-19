use regex::Regex;
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;
use url::Url;

pub const MAX_MCP_AUTH_HEADER_CHARS: usize = 4096;
pub const MAX_MCP_AUTH_HEADER_COUNT: usize = 5;

fn ipv4_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$").unwrap())
}

fn header_name_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9-]+$").unwrap())
}

fn bearer_shorthand_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^Bearer\s+(\S+)$").unwrap())
}

fn scheme_secret_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^(?:Bearer|Basic)\s+(\S+)$").unwrap())
}

fn is_blocked_auth_header(lower_name: &str) -> bool {
    matches!(
        lower_name,
        "host" | "content-length" | "transfer-encoding" | "connection"
    )
}

fn has_invalid_header_chars(value: &str) -> bool {
    value.chars().any(|c| !(0x20..=0x7E).contains(&(c as u32)))
}

fn parse_ipv4_octets(raw: &str) -> Option<[u8; 4]> {
    let caps = ipv4_re().captures(raw)?;
    let a: u16 = caps.get(1)?.as_str().parse().ok()?;
    let b: u16 = caps.get(2)?.as_str().parse().ok()?;
    let c: u16 = caps.get(3)?.as_str().parse().ok()?;
    let d: u16 = caps.get(4)?.as_str().parse().ok()?;
    if a > 255 || b > 255 || c > 255 || d > 255 {
        return None;
    }
    Some([a as u8, b as u8, c as u8, d as u8])
}

fn is_blocked_ipv4_octets(octets: [u8; 4]) -> bool {
    let [a, b, c, _] = octets;
    if a == 0 {
        return true;
    }
    if a == 10 {
        return true;
    }
    if a == 100 && (64..=127).contains(&b) {
        return true;
    }
    if a == 127 {
        return true;
    }
    if a == 169 && b == 254 {
        return true;
    }
    if a == 172 && (16..=31).contains(&b) {
        return true;
    }
    if a == 192 && b == 0 && (c == 0 || c == 2) {
        return true;
    }
    if a == 192 && b == 168 {
        return true;
    }
    if a == 198 && (b == 18 || b == 19) {
        return true;
    }
    if a == 198 && b == 51 && c == 100 {
        return true;
    }
    if a == 203 && b == 0 && c == 113 {
        return true;
    }
    if a >= 224 {
        return true;
    }
    false
}

fn parse_ipv6_hextets(raw: &str) -> Option<[u16; 8]> {
    let stripped = raw.trim().trim_start_matches('[').trim_end_matches(']');
    let cleaned = stripped.split('%').next()?.trim().to_ascii_lowercase();
    if cleaned.is_empty() || !cleaned.contains(':') {
        return None;
    }

    let parts: Vec<&str> = cleaned.split("::").collect();
    if parts.len() > 2 {
        return None;
    }

    let parse_group = |segment: &str| -> Option<Vec<u16>> {
        if segment.is_empty() {
            return Some(Vec::new());
        }
        let tokens: Vec<&str> = segment.split(':').collect();
        let mut hextets = Vec::with_capacity(tokens.len() + 1);
        for (i, tok) in tokens.iter().enumerate() {
            if tok.is_empty() {
                return None;
            }
            if tok.contains('.') {
                if i != tokens.len() - 1 {
                    return None;
                }
                let oct = parse_ipv4_octets(tok)?;
                hextets.push(((oct[0] as u16) << 8) | (oct[1] as u16));
                hextets.push(((oct[2] as u16) << 8) | (oct[3] as u16));
            } else {
                if tok.len() > 4 || !tok.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return None;
                }
                hextets.push(u16::from_str_radix(tok, 16).ok()?);
            }
        }
        Some(hextets)
    };

    if parts.len() == 1 {
        let full = parse_group(parts[0])?;
        if full.len() != 8 {
            return None;
        }
        let mut arr = [0u16; 8];
        arr.copy_from_slice(&full);
        return Some(arr);
    }

    let head = parse_group(parts[0])?;
    let tail = parse_group(parts[1])?;
    if head.len() + tail.len() >= 8 {
        return None;
    }
    let mut arr = [0u16; 8];
    for (idx, val) in head.iter().enumerate() {
        arr[idx] = *val;
    }
    let tail_start = 8 - tail.len();
    for (idx, val) in tail.iter().enumerate() {
        arr[tail_start + idx] = *val;
    }
    Some(arr)
}

fn is_blocked_ipv6_hextets(hextets: [u16; 8]) -> bool {
    let [h0, h1, h2, ..] = hextets;
    if (h0 & 0xe000) != 0x2000 {
        return true;
    }
    if h0 == 0x2002 {
        return true;
    }
    if h0 == 0x2001 && h1 == 0x0000 {
        return true;
    }
    if h0 == 0x2001 && h1 == 0x0db8 {
        return true;
    }
    if h0 == 0x2001 && h1 == 0x0002 && h2 == 0x0000 {
        return true;
    }
    if h0 == 0x2001 && (h1 & 0xfff0) == 0x0010 {
        return true;
    }
    if h0 == 0x3fff && (h1 & 0xf000) == 0x0000 {
        return true;
    }
    false
}

/// Returns true if an IPv4 or IPv6 literal is loopback, private, link-local,
/// CGNAT, metadata, transition-tunnel, multicast, or malformed.
pub fn is_blocked_ip_address(ip: &str) -> bool {
    let cleaned = ip
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .to_ascii_lowercase();
    if cleaned.is_empty() {
        return true;
    }
    if cleaned.contains(':') {
        let Some(hextets) = parse_ipv6_hextets(&cleaned) else {
            return true;
        };
        return is_blocked_ipv6_hextets(hextets);
    }
    let Some(octets) = parse_ipv4_octets(&cleaned) else {
        return true;
    };
    is_blocked_ipv4_octets(octets)
}

/// Exact helper for `link-reader.ts` (`isPrivateIp`).
pub fn is_private_ip(ip: &str) -> bool {
    let lower = ip.to_ascii_lowercase();
    if let Some(mapped) = lower.strip_prefix("::ffff:") {
        if parse_ipv4_octets(mapped).is_some() {
            return is_private_ip(mapped);
        }
    }
    if let Some([a, b, _, _]) = parse_ipv4_octets(&lower) {
        return a == 0
            || a == 10
            || a == 127
            || a >= 224
            || (a == 100 && (64..=127).contains(&b))
            || (a == 169 && b == 254)
            || (a == 172 && (16..=31).contains(&b))
            || (a == 192 && b == 168)
            || (a == 192 && b == 0)
            || (a == 198 && (b == 18 || b == 19));
    }
    lower == "::"
        || lower == "::1"
        || lower.starts_with("fc")
        || lower.starts_with("fd")
        || lower.starts_with("fe8")
        || lower.starts_with("fe9")
        || lower.starts_with("fea")
        || lower.starts_with("feb")
        || lower.starts_with("ff")
}

/// Exact helper for `attachments.ts` (`isFetchableUrl`).
pub fn is_fetchable_url(raw: &str) -> bool {
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https" && url.scheme() != "http" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return false;
    }
    let Some(host_str) = url.host_str() else {
        return false;
    };
    let host = host_str.to_ascii_lowercase();
    host.contains('.')
        && !host.ends_with(".local")
        && !host.ends_with(".internal")
        && host != "localhost"
}

fn is_blocked_mcp_hostname(raw_hostname: &str) -> bool {
    let host = raw_hostname
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .trim_end_matches('.')
        .to_ascii_lowercase();

    if host.is_empty() || host.contains("..") {
        return true;
    }
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".arpa")
        || host.ends_with(".localdomain")
    {
        return true;
    }
    if host.contains(':') || ipv4_re().is_match(&host) {
        return is_blocked_ip_address(&host);
    }
    if !host.contains('.') || host.bytes().all(|b| b.is_ascii_digit()) {
        return true;
    }
    false
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum UrlValidationResult {
    Ok { ok: bool, url: String },
    Err { ok: bool, error: String },
}

impl UrlValidationResult {
    fn ok(url: String) -> Self {
        Self::Ok { ok: true, url }
    }
    fn err(msg: impl Into<String>) -> Self {
        Self::Err {
            ok: false,
            error: msg.into(),
        }
    }
}

pub fn validate_mcp_server_url(raw: &str) -> UrlValidationResult {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return UrlValidationResult::err("MCP server URL is required.");
    }
    if trimmed.encode_utf16().count() > 2048 {
        return UrlValidationResult::err("MCP server URL is too long.");
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || (c as u32) <= 0x1f || (c as u32) == 0x7f)
    {
        return UrlValidationResult::err(
            "MCP server URL contains invalid whitespace or control characters.",
        );
    }

    if trimmed.len() < 8 || !trimmed[..8].eq_ignore_ascii_case("https://") {
        return UrlValidationResult::err("MCP server URL must use https://.");
    }

    let after_scheme = &trimmed[8..];
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let raw_authority = &after_scheme[..authority_end];
    if raw_authority.is_empty() {
        return UrlValidationResult::err("MCP server URL must include a host.");
    }
    if raw_authority.contains('@') {
        return UrlValidationResult::err("MCP server URL must not contain embedded credentials.");
    }
    if raw_authority.contains('%') {
        return UrlValidationResult::err(
            "MCP server host cannot contain percent-encoded characters.",
        );
    }

    let Ok(mut parsed) = Url::parse(trimmed) else {
        return UrlValidationResult::err("Enter a valid HTTPS MCP server URL.");
    };

    if parsed.scheme() != "https" {
        return UrlValidationResult::err("MCP server URL must use https://.");
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return UrlValidationResult::err("MCP server URL must not contain embedded credentials.");
    }

    let Some(host_str) = parsed.host_str() else {
        return UrlValidationResult::err("MCP server URL must include a host.");
    };
    let raw_hostname = host_str.trim_start_matches('[').trim_end_matches(']').trim();
    if raw_hostname.is_empty() {
        return UrlValidationResult::err("MCP server URL must include a host.");
    }
    if host_str.contains('%') || raw_hostname.contains('%') {
        return UrlValidationResult::err(
            "MCP server host cannot contain percent-encoded characters.",
        );
    }

    let normalized_hostname = raw_hostname.trim_end_matches('.').to_ascii_lowercase();
    if normalized_hostname.is_empty() || normalized_hostname.contains('%') {
        return UrlValidationResult::err("MCP server URL contains an invalid host.");
    }

    if is_blocked_mcp_hostname(&normalized_hostname) {
        return UrlValidationResult::err(
            "MCP server host cannot point to localhost, private networks, or cloud metadata addresses.",
        );
    }

    let formatted_host = if normalized_hostname.contains(':') {
        format!("[{}]", normalized_hostname)
    } else {
        normalized_hostname
    };
    if parsed.set_host(Some(&formatted_host)).is_err() {
        return UrlValidationResult::err("MCP server URL contains an invalid host.");
    }

    UrlValidationResult::ok(parsed.to_string())
}

pub fn sanitize_mcp_server_name(name: &str) -> String {
    let mut slug = String::new();
    let mut prev_underscore = false;
    for ch in name.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' {
            if ch == '_' {
                if !prev_underscore && !slug.is_empty() {
                    slug.push('_');
                    prev_underscore = true;
                }
            } else {
                slug.push(ch);
                prev_underscore = false;
            }
        } else if !prev_underscore && !slug.is_empty() {
            slug.push('_');
            prev_underscore = true;
        }
    }
    while slug.ends_with('_') {
        slug.pop();
    }
    if slug.len() > 24 {
        slug.truncate(24);
        while slug.ends_with('_') {
            slug.pop();
        }
    }
    if slug.is_empty() {
        "mcp".to_string()
    } else {
        slug
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum AuthHeaderResult {
    Ok {
        ok: bool,
        headers: BTreeMap<String, String>,
    },
    Err {
        ok: bool,
        error: String,
    },
}

impl AuthHeaderResult {
    fn ok(headers: BTreeMap<String, String>) -> Self {
        Self::Ok { ok: true, headers }
    }
    fn err(msg: impl Into<String>) -> Self {
        Self::Err {
            ok: false,
            error: msg.into(),
        }
    }
}

pub fn parse_auth_header_input(raw: &str) -> AuthHeaderResult {
    if has_invalid_header_chars(raw) {
        return AuthHeaderResult::err(
            "Auth header input cannot contain newline, control, or non-ASCII characters.",
        );
    }

    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return AuthHeaderResult::ok(BTreeMap::new());
    }

    if trimmed.len() > MAX_MCP_AUTH_HEADER_CHARS {
        return AuthHeaderResult::err(format!(
            "Auth header input must be at most {} characters.",
            MAX_MCP_AUTH_HEADER_CHARS
        ));
    }

    if trimmed.starts_with('{') {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            return AuthHeaderResult::err("Invalid JSON auth header object.");
        };
        let Some(map) = val.as_object() else {
            return AuthHeaderResult::err(
                "JSON auth headers must be an object mapping header names to values.",
            );
        };
        if map.is_empty() {
            return AuthHeaderResult::ok(BTreeMap::new());
        }
        if map.len() > MAX_MCP_AUTH_HEADER_COUNT {
            return AuthHeaderResult::err(format!(
                "At most {} auth headers are supported per server.",
                MAX_MCP_AUTH_HEADER_COUNT
            ));
        }

        let mut headers = BTreeMap::new();
        let mut seen_lower = HashSet::new();
        let mut total_chars = 0usize;

        for (raw_key, raw_val) in map {
            if has_invalid_header_chars(raw_key) {
                return AuthHeaderResult::err(
                    "Header name contains invalid control or non-ASCII characters.",
                );
            }
            let key = raw_key.trim();
            if !header_name_re().is_match(key) || key.len() > 128 {
                return AuthHeaderResult::err(format!("Invalid HTTP header name \"{}\".", raw_key));
            }
            let lower_key = key.to_ascii_lowercase();
            if is_blocked_auth_header(&lower_key) {
                return AuthHeaderResult::err(format!("Header \"{}\" cannot be overridden.", key));
            }
            if !seen_lower.insert(lower_key) {
                return AuthHeaderResult::err(format!("Duplicate header \"{}\" is not allowed.", key));
            }
            let Some(val_str) = raw_val.as_str() else {
                return AuthHeaderResult::err(format!("Header \"{}\" value must be a string.", key));
            };
            if has_invalid_header_chars(val_str) {
                return AuthHeaderResult::err(format!(
                    "Header \"{}\" value contains invalid control or non-ASCII characters.",
                    key
                ));
            }
            let value = val_str.trim();
            if value.is_empty() {
                return AuthHeaderResult::err(format!("Header \"{}\" value cannot be empty.", key));
            }
            total_chars += key.len() + value.len();
            headers.insert(key.to_string(), value.to_string());
        }

        if total_chars > MAX_MCP_AUTH_HEADER_CHARS {
            return AuthHeaderResult::err(format!(
                "Total auth header size must be at most {} characters.",
                MAX_MCP_AUTH_HEADER_CHARS
            ));
        }
        return AuthHeaderResult::ok(headers);
    }

    if let Some(caps) = bearer_shorthand_re().captures(trimmed) {
        let mut headers = BTreeMap::new();
        headers.insert(
            "Authorization".to_string(),
            format!("Bearer {}", caps.get(1).unwrap().as_str()),
        );
        return AuthHeaderResult::ok(headers);
    }

    if let Some(colon_idx) = trimmed.find(':') {
        if colon_idx > 0 {
            let raw_key = &trimmed[..colon_idx];
            if has_invalid_header_chars(raw_key) {
                return AuthHeaderResult::err(
                    "Header name contains invalid control or non-ASCII characters.",
                );
            }
            let key = raw_key.trim();
            let value = trimmed[colon_idx + 1..].trim();
            if !header_name_re().is_match(key) || key.len() > 128 {
                return AuthHeaderResult::err(
                    "Invalid header name. Use letters, numbers, and hyphens only.",
                );
            }
            if is_blocked_auth_header(&key.to_ascii_lowercase()) {
                return AuthHeaderResult::err(format!("Header \"{}\" cannot be overridden.", key));
            }
            if value.is_empty() {
                return AuthHeaderResult::err(format!("Header \"{}\" value cannot be empty.", key));
            }
            let mut headers = BTreeMap::new();
            headers.insert(key.to_string(), value.to_string());
            return AuthHeaderResult::ok(headers);
        }
    }

    AuthHeaderResult::err(
        "Enter \"Bearer <token>\", \"Header-Name: value\", or a JSON object like {\"Authorization\":\"Bearer ...\"}.",
    )
}

pub fn sanitize_mcp_tool_name(
    server_slug: &str,
    raw_tool_name: &str,
    used_names: Option<&[String]>,
) -> String {
    let clean_server = sanitize_mcp_server_name(server_slug);
    let mut clean_tool = String::new();
    let mut prev_underscore = false;
    for ch in raw_tool_name.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            if ch == '_' {
                if !prev_underscore && !clean_tool.is_empty() {
                    clean_tool.push('_');
                    prev_underscore = true;
                }
            } else {
                clean_tool.push(ch);
                prev_underscore = false;
            }
        } else if !prev_underscore && !clean_tool.is_empty() {
            clean_tool.push('_');
            prev_underscore = true;
        }
    }
    while clean_tool.ends_with('_') {
        clean_tool.pop();
    }
    if clean_tool.is_empty() {
        clean_tool.push_str("tool");
    }

    let prefix = format!("mcp_{}_", clean_server);
    let raw_combined = format!("{}{}", prefix, clean_tool);
    let mut base: String = raw_combined.chars().take(64).collect();
    while base.ends_with('_') || base.ends_with('-') {
        base.pop();
    }
    if base.is_empty() {
        base = format!("{}tool", prefix).chars().take(64).collect();
    }

    let Some(used) = used_names else {
        return base;
    };
    let used_set: HashSet<&str> = used.iter().map(String::as_str).collect();
    if !used_set.contains(base.as_str()) {
        return base;
    }

    for i in 2..1000 {
        let suffix = format!("_{}", i);
        let max_base = 64usize.saturating_sub(suffix.len()).max(1);
        let truncated: String = base.chars().take(max_base).collect();
        let candidate = format!("{}{}", truncated, suffix);
        if !used_set.contains(candidate.as_str()) {
            return candidate;
        }
    }

    format!("{}tool", prefix).chars().take(64).collect()
}

pub fn collect_header_secrets(headers: &BTreeMap<String, String>) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<String> = Vec::new();
    let mut push_unique = |s: String| {
        if seen.insert(s.clone()) {
            out.push(s);
        }
    };
    for (key, val) in headers {
        let trimmed = val.trim();
        if trimmed.is_empty() {
            continue;
        }
        push_unique(trimmed.to_string());
        push_unique(format!("{}: {}", key, trimmed));
        if let Some(caps) = scheme_secret_re().captures(trimmed) {
            let tok = caps.get(1).unwrap().as_str();
            if tok.encode_utf16().count() >= 8 {
                push_unique(tok.to_string());
            }
        }
    }
    out
}

pub fn truncate_mcp_output(raw: &str, max_chars: usize) -> String {
    let utf16_len = raw.encode_utf16().count();
    if utf16_len <= max_chars {
        return raw.to_string();
    }
    let marker = "\n...[truncated]";
    let marker_len = marker.encode_utf16().count();
    let budget = max_chars.saturating_sub(marker_len);
    let mut units = 0usize;
    let mut cut_byte = 0usize;
    for (idx, ch) in raw.char_indices() {
        let w = ch.len_utf16();
        if units + w > budget {
            break;
        }
        units += w;
        cut_byte = idx + ch.len_utf8();
    }
    format!("{}{}", &raw[..cut_byte], marker)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_ssrf_ips_and_urls_while_allowing_public_https() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.5",
            "192.168.1.10",
            "169.254.169.254",
            "0.0.0.0",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
        ] {
            assert!(is_blocked_ip_address(ip), "expected blocked: {ip}");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"] {
            assert!(!is_blocked_ip_address(ip), "expected allowed: {ip}");
        }

        assert_eq!(
            validate_mcp_server_url("https://mcp.context7.com/mcp"),
            UrlValidationResult::ok("https://mcp.context7.com/mcp".into())
        );
        for bad in [
            "http://mcp.context7.com/mcp",
            "https://localhost/mcp",
            "https://127.0.0.1/mcp",
            "https://0x7f000001/mcp",
            "https://2130706433/mcp",
            "https://[::ffff:169.254.169.254]/mcp",
            "https://user:pass@mcp.context7.com/mcp",
        ] {
            match validate_mcp_server_url(bad) {
                UrlValidationResult::Err { ok, .. } => assert!(!ok),
                other => panic!("expected rejection for {bad}, got {other:?}"),
            }
        }
    }

    #[test]
    fn parses_auth_headers_and_rejects_hop_by_hop_or_crlf() {
        let res = parse_auth_header_input(r#"{"Authorization":"Bearer synth_tok_123"}"#);
        match res {
            AuthHeaderResult::Ok { ok, headers } => {
                assert!(ok);
                let secrets = collect_header_secrets(&headers);
                assert!(secrets.contains(&"Bearer synth_tok_123".to_string()));
                assert!(secrets.contains(&"synth_tok_123".to_string()));
            }
            other => panic!("unexpected {other:?}"),
        }
        for bad in [
            r#"{"Host":"evil.example"}"#,
            r#"{"Connection":"keep-alive"}"#,
            "{\"X-Test\":\"ok\r\nX-Injected: bad\"}",
        ] {
            assert!(matches!(parse_auth_header_input(bad), AuthHeaderResult::Err { .. }));
        }
    }
}
