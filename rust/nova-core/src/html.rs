use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PageSummary {
    pub title: String,
    pub description: String,
    pub theme_color: String,
    pub colours: Vec<String>,
    pub fonts: Vec<String>,
    pub headings: Vec<String>,
    pub nav: Vec<String>,
    pub text: String,
}

fn tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").unwrap())
}

fn ws_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s+").unwrap())
}

fn style_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<style[^>]*>(.*?)</style>").unwrap())
}

fn inline_style_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)style=(?:"([^"]*)"|'([^']*)')"#).unwrap())
}

fn hex_color_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)#(?:[0-9a-f]{6}|[0-9a-f]{3})\b").unwrap())
}

fn font_family_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)font-family\s*:\s*([^;}{]+)").unwrap())
}

fn gfont_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)fonts\.googleapis\.com/css2?\?family=([^"'&]+)"#).unwrap())
}

fn noise_blocks_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?is)<script[^>]*>.*?</script>|<style[^>]*>.*?</style>|<noscript[^>]*>.*?</noscript>|<svg[^>]*>.*?</svg>",
        )
        .unwrap()
    })
}

fn heading_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?is)<h1[^>]*>(.*?)</h1>|<h2[^>]*>(.*?)</h2>|<h3[^>]*>(.*?)</h3>").unwrap()
    })
}

fn nav_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<nav[^>]*>.*?</nav>").unwrap())
}

fn anchor_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<a[^>]*>(.*?)</a>").unwrap())
}

fn title_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap())
}

fn body_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?is)<body[^>]*>.*</body>").unwrap())
}

fn meta_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r#"(?i)<meta[^>]+(?:name|property)=["']([^"']+)["'][^>]*content=["']([^"']*)"#,
        )
        .unwrap()
    })
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
}

fn text_of(html: &str) -> String {
    let stripped = tag_re().replace_all(html, " ");
    let decoded = decode_entities(&stripped);
    ws_re().replace_all(&decoded, " ").trim().to_string()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

fn slice_utf16(s: &str, max_units: usize) -> String {
    let mut units = 0usize;
    let mut cut = 0usize;
    for (idx, ch) in s.char_indices() {
        let w = ch.len_utf16();
        if units + w > max_units {
            break;
        }
        units += w;
        cut = idx + ch.len_utf8();
    }
    s[..cut].to_string()
}

/// Extracts design-relevant metadata, colours, fonts, headings, nav, and body text.
pub fn summarize_page(html: &str, css: &[String]) -> PageSummary {
    let mut meta_map: HashMap<String, String> = HashMap::new();
    for caps in meta_tag_re().captures_iter(html) {
        let name = caps.get(1).unwrap().as_str().to_ascii_lowercase();
        let content = caps.get(2).unwrap().as_str().to_string();
        meta_map.entry(name).or_insert(content);
    }

    let mut all_css = String::new();
    for caps in style_tag_re().captures_iter(html) {
        if !all_css.is_empty() {
            all_css.push('\n');
        }
        all_css.push_str(caps.get(1).unwrap().as_str());
    }
    all_css.push('\n');
    for sheet in css {
        all_css.push_str(sheet);
        all_css.push('\n');
    }
    for caps in inline_style_re().captures_iter(html) {
        if let Some(m) = caps.get(1).or_else(|| caps.get(2)) {
            all_css.push_str(m.as_str());
            all_css.push(';');
        }
    }

    // Preserve first-seen insertion order for deterministic ties matching JS Map.
    let mut colour_counts: HashMap<String, (usize, usize)> = HashMap::new();
    let mut order = 0usize;
    for m in hex_color_re().find_iter(&all_css) {
        let raw = m.as_str().to_ascii_lowercase();
        let hex = if raw.len() == 4 {
            let b = raw.as_bytes();
            format!(
                "#{}{}{}{}{}{}",
                b[1] as char,
                b[1] as char,
                b[2] as char,
                b[2] as char,
                b[3] as char,
                b[3] as char
            )
        } else {
            raw
        };
        colour_counts
            .entry(hex)
            .and_modify(|(count, _)| *count += 1)
            .or_insert_with(|| {
                let idx = order;
                order += 1;
                (1, idx)
            });
    }
    let mut colour_entries: Vec<(String, usize, usize)> = colour_counts
        .into_iter()
        .map(|(hex, (count, idx))| (hex, count, idx))
        .collect();
    colour_entries.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
    let colours: Vec<String> = colour_entries
        .into_iter()
        .take(12)
        .map(|(hex, _, _)| hex)
        .collect();

    let mut fonts: Vec<String> = Vec::new();
    let mut add_font = |name: String| {
        if !name.is_empty() && !fonts.contains(&name) && fonts.len() < 6 {
            fonts.push(name);
        }
    };
    for caps in font_family_re().captures_iter(&all_css) {
        let first = caps
            .get(1)
            .unwrap()
            .as_str()
            .split(',')
            .next()
            .unwrap_or("")
            .replace(['"', '\''], "")
            .trim()
            .to_string();
        if !first.is_empty()
            && !first.starts_with("var(")
            && !matches!(
                first.to_ascii_lowercase().as_str(),
                "inherit" | "initial" | "sans-serif" | "serif" | "monospace" | "system-ui"
            )
        {
            add_font(first);
        }
    }
    for caps in gfont_re().captures_iter(html) {
        let decoded = percent_decode(caps.get(1).unwrap().as_str());
        let name = decoded
            .split(':')
            .next()
            .unwrap_or("")
            .replace('+', " ");
        add_font(name);
    }

    let body = noise_blocks_re().replace_all(html, " ");
    let mut headings = Vec::new();
    for caps in heading_re().captures_iter(&body) {
        let (level, inner) = if let Some(m) = caps.get(1) {
            (1, m.as_str())
        } else if let Some(m) = caps.get(2) {
            (2, m.as_str())
        } else if let Some(m) = caps.get(3) {
            (3, m.as_str())
        } else {
            continue;
        };
        let h = format!("h{}: {}", level, text_of(inner));
        if h.len() > 4 {
            headings.push(h);
            if headings.len() >= 20 {
                break;
            }
        }
    }

    let mut nav = Vec::new();
    if let Some(nav_match) = nav_re().find(&body) {
        for caps in anchor_re().captures_iter(nav_match.as_str()) {
            let label = text_of(caps.get(1).unwrap().as_str());
            if !label.is_empty() {
                nav.push(label);
                if nav.len() >= 12 {
                    break;
                }
            }
        }
    }

    let title = title_re()
        .captures(html)
        .and_then(|c| c.get(1))
        .map(|m| text_of(m.as_str()))
        .unwrap_or_default();
    let description = decode_entities(
        meta_map
            .get("description")
            .or_else(|| meta_map.get("og:description"))
            .map(String::as_str)
            .unwrap_or(""),
    );
    let theme_color = meta_map.get("theme-color").cloned().unwrap_or_default();
    let body_slice = body_re()
        .find(&body)
        .map(|m| m.as_str())
        .unwrap_or(body.as_ref());
    let text = slice_utf16(&text_of(body_slice), 2500);

    PageSummary {
        title,
        description,
        theme_color,
        colours,
        fonts,
        headings,
        nav,
        text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summarizes_html_and_css_accurately() {
        let html = r##"
          <html><head>
            <title>Acme &amp; Co</title>
            <meta name="description" content="Fast builds &amp; clean UI">
            <meta name="theme-color" content="#0f172a">
            <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500" rel="stylesheet">
            <style>body { color: #fff; background: #0f172a; font-family: 'Inter', sans-serif; }</style>
          </head><body>
            <nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav>
            <h1>Ship Faster</h1>
            <script>console.log("hidden")</script>
            <p>Hello world</p>
          </body></html>
        "##;
        let summary = summarize_page(html, &["a { color: #ffffff; }".into()]);
        assert_eq!(summary.title, "Acme & Co");
        assert_eq!(summary.description, "Fast builds & clean UI");
        assert_eq!(summary.theme_color, "#0f172a");
        assert_eq!(summary.colours[0], "#ffffff");
        assert!(summary.fonts.contains(&"Inter".to_string()));
        assert!(summary.fonts.contains(&"Space Grotesk".to_string()));
        assert_eq!(summary.headings, vec!["h1: Ship Faster"]);
        assert_eq!(summary.nav, vec!["Home", "Pricing"]);
        assert!(!summary.text.contains("hidden"));
    }
}
