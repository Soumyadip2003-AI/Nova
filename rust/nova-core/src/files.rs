use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

pub const MAX_PULLED_FILE_BYTES: usize = 500_000;
pub const MAX_PULLED_FILES: usize = 200;

fn env_file_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:^|/)\.env(?:\.|$)").unwrap())
}

fn is_ignored_pull_dir(seg: &str) -> bool {
    matches!(seg, ".git" | "node_modules" | ".next" | "dist" | ".turbo")
}

fn is_binary_ext(ext: &str) -> bool {
    matches!(
        ext,
        ".png"
            | ".jpg"
            | ".jpeg"
            | ".gif"
            | ".webp"
            | ".ico"
            | ".pdf"
            | ".zip"
            | ".woff"
            | ".woff2"
            | ".ttf"
            | ".otf"
            | ".mp4"
            | ".mp3"
            | ".db"
            | ".sqlite"
            | ".sqlite3"
            | ".exe"
            | ".dmg"
            | ".wasm"
    )
}

pub fn is_env_file_path(file_path: &str) -> bool {
    env_file_re().is_match(file_path.trim())
}

pub fn strip_env_files(files: BTreeMap<String, String>) -> BTreeMap<String, String> {
    files
        .into_iter()
        .filter(|(path, _)| !is_env_file_path(path))
        .collect()
}

pub fn normalize_allowed_pull_path(raw_path: &str) -> Option<String> {
    let normalized = raw_path.trim().trim_start_matches('/');
    if normalized.is_empty() || normalized.contains('\0') || normalized.contains('\\') {
        return None;
    }

    let segments: Vec<&str> = normalized.split('/').collect();
    if segments
        .iter()
        .any(|seg| seg.is_empty() || *seg == "." || *seg == ".." || *seg == "__proto__" || is_ignored_pull_dir(seg))
    {
        return None;
    }

    if is_env_file_path(normalized) {
        return None;
    }

    let file_name = segments.last().copied().unwrap_or("");
    if let Some(dot_idx) = file_name.rfind('.') {
        if dot_idx > 0 {
            let ext = file_name[dot_idx..].to_ascii_lowercase();
            if is_binary_ext(&ext) {
                return None;
            }
        }
    }

    Some(normalized.to_string())
}

#[derive(Debug, Deserialize)]
pub struct PullFileEntry {
    pub path: Option<String>,
    pub content: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SanitizedPullResult {
    pub files: BTreeMap<String, String>,
    pub skipped: usize,
}

pub fn sanitize_pulled_files(entries: Vec<PullFileEntry>) -> SanitizedPullResult {
    let mut files: BTreeMap<String, String> = BTreeMap::new();
    let mut file_count = 0usize;
    let mut skipped = 0usize;

    for entry in entries {
        let (Some(raw_path), Some(content)) = (entry.path, entry.content) else {
            skipped += 1;
            continue;
        };

        let Some(normalized) = normalize_allowed_pull_path(&raw_path) else {
            skipped += 1;
            continue;
        };

        if content.contains('\0') || content.len() > MAX_PULLED_FILE_BYTES {
            skipped += 1;
            continue;
        }

        let already_present = files.contains_key(&normalized);
        if !already_present && file_count >= MAX_PULLED_FILES {
            skipped += 1;
            continue;
        }

        files.insert(normalized, content);
        if !already_present {
            file_count += 1;
        }
    }

    SanitizedPullResult { files, skipped }
}

fn text_extensions() -> &'static HashSet<&'static str> {
    static SET: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| {
        [
            "txt", "md", "markdown", "csv", "tsv", "json", "html", "htm", "css", "scss", "js",
            "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte", "xml", "yaml", "yml", "toml", "sql",
            "py",
        ]
        .into_iter()
        .collect()
    })
}

pub fn file_kind(mime_type: &str, name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    let is_image_type = matches!(
        mime_type,
        "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/svg+xml"
    );
    if is_image_type || matches!(ext, "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg") {
        return "image";
    }
    if mime_type.starts_with("video/") || matches!(ext, "mp4" | "mov" | "webm" | "m4v") {
        return "recording";
    }
    if mime_type == "application/pdf" || ext == "pdf" {
        return "pdf";
    }
    if mime_type.starts_with("text/")
        || mime_type == "application/json"
        || text_extensions().contains(ext)
    {
        return "text";
    }
    "unsupported"
}

pub fn upload_type(kind: &str, mime_type: &str, name: &str) -> String {
    if kind == "pdf" {
        return "application/pdf".to_string();
    }
    if kind == "text" {
        return if mime_type.starts_with("text/") || mime_type == "application/json" {
            mime_type.to_string()
        } else {
            "text/plain".to_string()
        };
    }
    if kind == "image" && mime_type.is_empty() {
        return if name.to_ascii_lowercase().ends_with(".svg") {
            "image/svg+xml".to_string()
        } else {
            "image/png".to_string()
        };
    }
    mime_type.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_env_and_sanitizes_pulled_files() {
        assert!(is_env_file_path(".env"));
        assert!(is_env_file_path("apps/web/.env.local"));
        assert!(!is_env_file_path("src/env.ts"));

        assert_eq!(normalize_allowed_pull_path("/src/app.tsx").as_deref(), Some("src/app.tsx"));
        assert_eq!(normalize_allowed_pull_path("../etc/passwd"), None);
        assert_eq!(normalize_allowed_pull_path("node_modules/a/index.js"), None);
        assert_eq!(normalize_allowed_pull_path("public/logo.png"), None);

        let res = sanitize_pulled_files(vec![
            PullFileEntry {
                path: Some("src/index.ts".into()),
                content: Some("export const ok = 1;".into()),
            },
            PullFileEntry {
                path: Some(".env.production".into()),
                content: Some("SECRET=1".into()),
            },
        ]);
        assert_eq!(res.files.len(), 1);
        assert_eq!(res.skipped, 1);

        assert_eq!(file_kind("", "schema.sql"), "text");
        assert_eq!(upload_type("text", "", "schema.sql"), "text/plain");
        assert_eq!(file_kind("", "demo.mp4"), "recording");
        assert_eq!(file_kind("", "icon.svg"), "image");
        assert_eq!(upload_type("image", "", "icon.svg"), "image/svg+xml");
    }
}
