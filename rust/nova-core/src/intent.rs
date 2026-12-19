use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectionResult {
    pub is_question: bool,
    pub confidence: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_pattern: Option<String>,
}

fn code_imperative_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:please\s+)?(?:show|add|make|let|put|move|remove|delete|hide|rename|use|replace|turn|set|give|display|allow|switch|swap|center|align|increase|decrease|change|update|fix|improve|create|build|include|insert|sort|filter|group|save|store|connect|enable|disable)\b").unwrap()
    })
}

fn code_patterns() -> &'static Vec<(&'static str, Regex)> {
    static PATS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    PATS.get_or_init(|| {
        vec![
            (
                "/^(make|create|build|generate|develop|design|implement|code|write)\\s+(a|an|the|me|this)?\\s*/i",
                Regex::new(r"(?i)^(?:make|create|build|generate|develop|design|implement|code|write)\s+(?:a|an|the|me|this)?\s*").unwrap(),
            ),
            (
                "/^add\\s+(a|an|the)?\\s*(new\\s+)?(feature|component|page|section|button|form|modal)/i",
                Regex::new(r"(?i)^add\s+(?:a|an|the)?\s*(?:new\s+)?(?:feature|component|page|section|button|form|modal)").unwrap(),
            ),
            (
                "/^(change|modify|update|fix|refactor|improve|enhance)\\s+(the|this|that)?\\s*(code|component|page|style|layout|design)/i",
                Regex::new(r"(?i)^(?:change|modify|update|fix|refactor|improve|enhance)\s+(?:the|this|that)?\s*(?:code|component|page|style|layout|design)").unwrap(),
            ),
            (
                "/^(add|put|place|insert|include)\\s+(a|an|the)?\\s*(button|form|input|modal|sidebar|header|footer|navbar|menu)/i",
                Regex::new(r"(?i)^(?:add|put|place|insert|include)\s+(?:a|an|the)?\s*(?:button|form|input|modal|sidebar|header|footer|navbar|menu)").unwrap(),
            ),
            (
                "/^(make|change)\\s+(it|this|the)?\\s*(look|style|color|size|bigger|smaller|responsive)/i",
                Regex::new(r"(?i)^(?:make|change)\s+(?:it|this|the)?\s*(?:look|style|color|size|bigger|smaller|responsive)").unwrap(),
            ),
            (
                "/(clone|replica|copy|like)\\s+(of\\s+)?(twitter|facebook|instagram|youtube|netflix|spotify|airbnb|uber)/i",
                Regex::new(r"(?i)(?:clone|replica|copy|like)\s+(?:of\s+)?(?:twitter|facebook|instagram|youtube|netflix|spotify|airbnb|uber)").unwrap(),
            ),
        ]
    })
}

fn question_patterns() -> &'static Vec<(&'static str, Regex)> {
    static PATS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    PATS.get_or_init(|| {
        vec![
            (
                "/^(what|why|how|when|where|who|which|can you explain|could you explain|please explain)/i",
                Regex::new(r"(?i)^(?:what|why|how|when|where|who|which|can you explain|could you explain|please explain)").unwrap(),
            ),
            ("/\\?$/", Regex::new(r"\?$").unwrap()),
            (
                "/explain\\s+(this|that|the|how|why|what)/i",
                Regex::new(r"(?i)explain\s+(?:this|that|the|how|why|what)").unwrap(),
            ),
            (
                "/tell\\s+me\\s+(about|how|why|what)/i",
                Regex::new(r"(?i)tell\s+me\s+(?:about|how|why|what)").unwrap(),
            ),
            (
                "/describe\\s+(this|that|the|how)/i",
                Regex::new(r"(?i)describe\s+(?:this|that|the|how)").unwrap(),
            ),
            (
                "/what\\s+(is|are|does|do|did|was|were|would|could|should)/i",
                Regex::new(r"(?i)what\s+(?:is|are|does|do|did|was|were|would|could|should)").unwrap(),
            ),
            (
                "/how\\s+(does|do|did|can|could|would|should|is|are|many|much)/i",
                Regex::new(r"(?i)how\s+(?:does|do|did|can|could|would|should|is|are|many|much)").unwrap(),
            ),
            (
                "/why\\s+(does|do|did|is|are|was|were|would|could|should)/i",
                Regex::new(r"(?i)why\s+(?:does|do|did|is|are|was|were|would|could|should)").unwrap(),
            ),
            (
                "/can\\s+you\\s+(explain|tell|describe|help me understand)/i",
                Regex::new(r"(?i)can\s+you\s+(?:explain|tell|describe|help me understand)").unwrap(),
            ),
            (
                "/help\\s+me\\s+understand/i",
                Regex::new(r"(?i)help\s+me\s+understand").unwrap(),
            ),
            (
                "/i\\s+don'?t\\s+understand/i",
                Regex::new(r"(?i)i\s+don'?t\s+understand").unwrap(),
            ),
            (
                "/what'?s\\s+the\\s+(difference|purpose|reason|point)/i",
                Regex::new(r"(?i)what'?s\s+the\s+(?:difference|purpose|reason|point)").unwrap(),
            ),
            (
                "/how\\s+does\\s+(this|that|it)\\s+work/i",
                Regex::new(r"(?i)how\s+does\s+(?:this|that|it)\s+work").unwrap(),
            ),
            (
                "/what\\s+(did\\s+you|have\\s+you)\\s+(make|create|build|do|use)/i",
                Regex::new(r"(?i)what\s+(?:did\s+you|have\s+you)\s+(?:make|create|build|do|use)").unwrap(),
            ),
            (
                "/how\\s+(did\\s+you|have\\s+you)\\s+(make|create|build|do|implement)/i",
                Regex::new(r"(?i)how\s+(?:did\s+you|have\s+you)\s+(?:make|create|build|do|implement)").unwrap(),
            ),
            (
                "/what\\s+(languages?|technologies?|frameworks?|libraries?|tools?)\\s+(did|do|are|were)/i",
                Regex::new(r"(?i)what\s+(?:languages?|technologies?|frameworks?|libraries?|tools?)\s+(?:did|do|are|were)").unwrap(),
            ),
            (
                "/how\\s+(many|much)\\s+(files?|components?|lines?|functions?)/i",
                Regex::new(r"(?i)how\s+(?:many|much)\s+(?:files?|components?|lines?|functions?)").unwrap(),
            ),
            (
                "/how\\s+(can|could|do|would)\\s+(i|we)\\s+(add|improve|change|modify|update)/i",
                Regex::new(r"(?i)how\s+(?:can|could|do|would)\s+(?:i|we)\s+(?:add|improve|change|modify|update)").unwrap(),
            ),
            (
                "/what\\s+(can|could|should)\\s+(i|we)\\s+(add|improve|change)/i",
                Regex::new(r"(?i)what\s+(?:can|could|should)\s+(?:i|we)\s+(?:add|improve|change)").unwrap(),
            ),
            (
                "/what\\s+(features?|improvements?|changes?)\\s+(can|could|should)/i",
                Regex::new(r"(?i)what\s+(?:features?|improvements?|changes?)\s+(?:can|could|should)").unwrap(),
            ),
            (
                "/any\\s+(suggestions?|recommendations?|ideas?)/i",
                Regex::new(r"(?i)any\s+(?:suggestions?|recommendations?|ideas?)").unwrap(),
            ),
            (
                "/thanks|thank\\s+you/i",
                Regex::new(r"(?i)thanks|thank\s+you").unwrap(),
            ),
            (
                "/^(hi|hello|hey)\\s*[!.,]?\\s*$/i",
                Regex::new(r"(?i)^(?:hi|hello|hey)\s*[!.,]?\s*$").unwrap(),
            ),
            ("/good\\s+(job|work)/i", Regex::new(r"(?i)good\s+(?:job|work)").unwrap()),
        ]
    })
}

fn match_code_pattern(trimmed: &str) -> Option<&'static str> {
    if !trimmed.ends_with('?') && code_imperative_re().is_match(trimmed) {
        return Some("imperative_code_request");
    }
    for (label, re) in code_patterns() {
        if re.is_match(trimmed) {
            return Some(label);
        }
    }
    None
}

pub fn detect_question_or_code(input: &str) -> DetectionResult {
    let trimmed = input.trim();
    let utf16_len = trimmed.encode_utf16().count();

    if utf16_len < 10 && match_code_pattern(trimmed).is_none() {
        return DetectionResult {
            is_question: true,
            confidence: 0.7,
            matched_pattern: Some("short_input".to_string()),
        };
    }

    if let Some(pat) = match_code_pattern(trimmed) {
        return DetectionResult {
            is_question: false,
            confidence: 0.9,
            matched_pattern: Some(pat.to_string()),
        };
    }

    for (label, re) in question_patterns() {
        if re.is_match(trimmed) {
            return DetectionResult {
                is_question: true,
                confidence: 0.85,
                matched_pattern: Some((*label).to_string()),
            };
        }
    }

    DetectionResult {
        is_question: false,
        confidence: 0.5,
        matched_pattern: Some("default".to_string()),
    }
}

pub fn is_definitely_question(input: &str) -> bool {
    let res = detect_question_or_code(input);
    res.is_question && res.confidence >= 0.7
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_questions_from_code_commands() {
        assert!(is_definitely_question("How does authentication work in this app?"));
        assert!(is_definitely_question("hi!"));
        assert!(!is_definitely_question("Show how many tasks are open"));
        assert!(!is_definitely_question("Build a dark mode landing page"));
        assert!(is_definitely_question("Show how many tasks are open?"));
    }
}
