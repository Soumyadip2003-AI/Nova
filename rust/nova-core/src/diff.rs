use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_line: Option<usize>,
}

const MAX_DP_CELLS: usize = 400_000;

/// Compact LCS-based line diff matching `src/lib/diff.ts`.
pub fn diff_lines(before: &str, after: &str) -> Vec<DiffLine> {
    if before == after {
        if after.is_empty() {
            return Vec::new();
        }
        return after
            .split('\n')
            .enumerate()
            .map(|(idx, text)| DiffLine {
                kind: "context",
                text: text.to_string(),
                old_line: Some(idx + 1),
                new_line: Some(idx + 1),
            })
            .collect();
    }

    let a: Vec<&str> = if before.is_empty() {
        Vec::new()
    } else {
        before.split('\n').collect()
    };
    let b: Vec<&str> = if after.is_empty() {
        Vec::new()
    } else {
        after.split('\n').collect()
    };

    let n = a.len();
    let m = b.len();

    if n.saturating_mul(m) > MAX_DP_CELLS {
        let mut out = Vec::with_capacity(n + m);
        for (idx, line) in a.iter().enumerate() {
            out.push(DiffLine {
                kind: "remove",
                text: (*line).to_string(),
                old_line: Some(idx + 1),
                new_line: None,
            });
        }
        for (idx, line) in b.iter().enumerate() {
            out.push(DiffLine {
                kind: "add",
                text: (*line).to_string(),
                old_line: None,
                new_line: Some(idx + 1),
            });
        }
        return out;
    }

    let stride = m + 1;
    let mut dp = vec![0u32; (n + 1) * stride];

    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i * stride + j] = if a[i] == b[j] {
                dp[(i + 1) * stride + (j + 1)] + 1
            } else {
                dp[(i + 1) * stride + j].max(dp[i * stride + (j + 1)])
            };
        }
    }

    let mut out = Vec::with_capacity(n + m);
    let mut i = 0;
    let mut j = 0;
    while i < n && j < m {
        if a[i] == b[j] {
            out.push(DiffLine {
                kind: "context",
                text: a[i].to_string(),
                old_line: Some(i + 1),
                new_line: Some(j + 1),
            });
            i += 1;
            j += 1;
        } else if dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)] {
            out.push(DiffLine {
                kind: "remove",
                text: a[i].to_string(),
                old_line: Some(i + 1),
                new_line: None,
            });
            i += 1;
        } else {
            out.push(DiffLine {
                kind: "add",
                text: b[j].to_string(),
                old_line: None,
                new_line: Some(j + 1),
            });
            j += 1;
        }
    }
    while i < n {
        out.push(DiffLine {
            kind: "remove",
            text: a[i].to_string(),
            old_line: Some(i + 1),
            new_line: None,
        });
        i += 1;
    }
    while j < m {
        out.push(DiffLine {
            kind: "add",
            text: b[j].to_string(),
            old_line: None,
            new_line: Some(j + 1),
        });
        j += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_exact_lcs_diff_and_handles_empty() {
        assert!(diff_lines("", "").is_empty());
        let same = diff_lines("a\nb", "a\nb");
        assert_eq!(same.len(), 2);
        assert_eq!(same[0].kind, "context");

        let changed = diff_lines("a\nb\nc", "a\nx\nc\nd");
        let kinds: Vec<&str> = changed.iter().map(|l| l.kind).collect();
        assert_eq!(kinds, vec!["context", "remove", "add", "context", "add"]);
        assert_eq!(changed[1].text, "b");
        assert_eq!(changed[2].text, "x");
        assert_eq!(changed[4].new_line, Some(4));
    }
}
