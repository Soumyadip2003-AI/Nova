use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

fn log_bearer_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}").unwrap())
}

fn log_sk_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{12,})\b").unwrap())
}

fn log_gh_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,})\b").unwrap()
    })
}

fn log_aiza_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:AIza[0-9A-Za-z_-]{20,})\b").unwrap())
}

fn log_e2b_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\b(?:e2b_[A-Za-z0-9_-]{12,})\b").unwrap())
}

fn log_pg_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)(postgres(?:ql)?://[^:\s/]+:)([^@\s]+)(@)").unwrap())
}

fn pub_gh_pat_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"github_pat_[A-Za-z0-9_]+").unwrap())
}

fn pub_gh_tok_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"gh[pousr]_[A-Za-z0-9_]+").unwrap())
}

fn pub_bearer_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)Bearer\s+\S+").unwrap())
}

/// Redacts API keys, Bearer tokens, and PostgreSQL credentials for structured logs.
pub fn redact_secrets(input: &str) -> String {
    let s = log_bearer_re().replace_all(input, "${1}[REDACTED]");
    let s = log_sk_re().replace_all(&s, "[REDACTED_KEY]");
    let s = log_gh_re().replace_all(&s, "[REDACTED_TOKEN]");
    let s = log_aiza_re().replace_all(&s, "[REDACTED_KEY]");
    let s = log_e2b_re().replace_all(&s, "[REDACTED_KEY]");
    log_pg_re().replace_all(&s, "${1}[REDACTED]${3}").into_owned()
}

/// Scrubs explicit secret strings and GitHub/Bearer token patterns from error messages.
pub fn redact_secret_tokens(message: &str, secrets: &[String]) -> String {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut unique: Vec<&str> = Vec::new();
    for s in secrets {
        let trimmed = s.trim();
        if !trimmed.is_empty() && seen.insert(trimmed) {
            unique.push(trimmed);
        }
    }
    unique.sort_by_key(|a| std::cmp::Reverse(a.encode_utf16().count()));

    let mut out = message.to_string();
    for secret in unique {
        out = out.replace(secret, "[redacted]");
    }
    let s = pub_gh_pat_re().replace_all(&out, "[redacted]");
    let s = pub_gh_tok_re().replace_all(&s, "[redacted]");
    pub_bearer_re().replace_all(&s, "[redacted]").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_logger_and_publish_secrets() {
        let sk = format!("sk-proj-{}", "a".repeat(24));
        let gh = format!("github_pat_{}", "b".repeat(24));
        let raw = format!("Auth Bearer {sk} token={gh} db=postgresql://admin:supersecret@db.example.com/nova");
        let clean = redact_secrets(&raw);
        assert!(!clean.contains(&sk));
        assert!(!clean.contains(&gh));
        assert!(!clean.contains("supersecret"));
        assert!(clean.contains("Bearer [REDACTED]"));
        assert!(clean.contains("[REDACTED_TOKEN]"));
        assert!(clean.contains("postgresql://admin:[REDACTED]@db.example.com/nova"));

        let pub_clean = redact_secret_tokens(
            "failed with my-secret-token and Bearer xyz123456789",
            &["my-secret-token".into()],
        );
        assert_eq!(pub_clean, "failed with [redacted] and [redacted]");
    }
}
