use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownHeading {
    pub level: u8,
    pub text: String,
    pub line: u32,
}

pub fn normalize_rel_path(rel: &str) -> String {
    rel.replace('\\', "/").trim_start_matches('/').to_string()
}

pub fn identity_key_of(rel: &str) -> String {
    normalize_rel_path(rel).to_lowercase()
}

pub fn extension_of(rel: &str) -> String {
    let norm = normalize_rel_path(rel);
    let leaf = norm.rsplit('/').next().unwrap_or(&norm);
    match leaf.rfind('.') {
        Some(dot) if dot > 0 => leaf[dot..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

pub fn parent_path_of(rel: &str) -> String {
    let norm = normalize_rel_path(rel);
    match norm.rfind('/') {
        Some(idx) if idx > 0 => norm[..idx].to_string(),
        _ => String::new(),
    }
}

pub fn display_title_of(rel: &str, extensions: &[String]) -> String {
    let norm = normalize_rel_path(rel);
    let leaf = norm.rsplit('/').next().unwrap_or(&norm);
    let lower = leaf.to_ascii_lowercase();
    for ext in extensions {
        let ext_lower = if ext.starts_with('.') {
            ext.to_ascii_lowercase()
        } else {
            format!(".{}", ext.to_ascii_lowercase())
        };
        if lower.ends_with(&ext_lower) && leaf.len() > ext_lower.len() {
            return leaf[..leaf.len() - ext_lower.len()].to_string();
        }
    }
    match leaf.rfind('.') {
        Some(dot) if dot > 0 => leaf[..dot].to_string(),
        _ => leaf.to_string(),
    }
}

/// Extract Markdown headings (`#`..`######`), skipping fenced code blocks.
pub fn extract_markdown_headings(body: &str) -> Vec<MarkdownHeading> {
    let mut headings = Vec::new();
    let mut fence_char: Option<char> = None;

    for (idx, line) in body.lines().enumerate() {
        let trimmed = line.trim();
        if let Some(ch) = detect_fence_marker(trimmed) {
            match fence_char {
                None => fence_char = Some(ch),
                Some(active) if active == ch => fence_char = None,
                _ => {}
            }
            continue;
        }
        if fence_char.is_some() {
            continue;
        }
        if let Some((level, text)) = parse_atx_heading(trimmed) {
            headings.push(MarkdownHeading {
                level,
                text,
                line: (idx + 1) as u32,
            });
        }
    }

    headings
}

fn detect_fence_marker(trimmed: &str) -> Option<char> {
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 3 && bytes[0] == b'`' && bytes[1] == b'`' && bytes[2] == b'`' {
        return Some('`');
    }
    if bytes.len() >= 3 && bytes[0] == b'~' && bytes[1] == b'~' && bytes[2] == b'~' {
        return Some('~');
    }
    None
}

fn parse_atx_heading(trimmed: &str) -> Option<(u8, String)> {
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let rest = &trimmed[hashes..];
    if !rest.starts_with(' ') && !rest.starts_with('\t') {
        return None;
    }
    let text = rest.trim().trim_end_matches('#').trim();
    if text.is_empty() {
        return None;
    }
    Some((hashes as u8, text.to_string()))
}

/// Extract relative attachment references (`attachments/...` or `附件/...`) from Markdown/HTML.
pub fn extract_attachment_refs(body: &str) -> Vec<String> {
    let mut refs = BTreeSet::new();
    for prefix in ["attachments/", "附件/"] {
        let mut search_from = 0usize;
        while let Some(pos) = body[search_from..].find(prefix) {
            let abs_start = search_from + pos;
            let rest = &body[abs_start..];
            let end = rest
                .find(|ch: char| {
                    ch.is_whitespace()
                        || matches!(ch, '"' | '\'' | ')' | '>' | '<' | '`' | '[' | ']')
                })
                .unwrap_or(rest.len());
            let candidate = rest[..end].trim_end_matches(['.', ',', ';']);
            if candidate.len() > prefix.len() {
                let normalized = normalize_rel_path(candidate);
                if !normalized.contains("..") {
                    refs.insert(normalized);
                }
            }
            search_from = abs_start + prefix.len();
        }
    }
    refs.into_iter().collect()
}

pub fn matches_all_terms(haystack: &str, terms: &[String], case_sensitive: bool) -> bool {
    if terms.is_empty() {
        return true;
    }
    if case_sensitive {
        terms.iter().all(|term| haystack.contains(term.as_str()))
    } else {
        let lower = haystack.to_lowercase();
        terms
            .iter()
            .all(|term| lower.contains(&term.to_lowercase()))
    }
}

pub fn count_term_matches(text: &str, terms: &[String], case_sensitive: bool) -> usize {
    if text.is_empty() || terms.is_empty() {
        return 0;
    }
    let mut total = 0usize;
    if case_sensitive {
        for term in terms {
            if !term.is_empty() {
                total += text.matches(term.as_str()).count();
            }
        }
    } else {
        let lower = text.to_lowercase();
        for term in terms {
            let needle = term.to_lowercase();
            if !needle.is_empty() {
                total += lower.matches(&needle).count();
            }
        }
    }
    total
}

/// Collapse whitespace and return a char-boundary-safe snippet centered on the first matching term.
pub fn create_snippet(body: &str, terms: &[String], case_sensitive: bool) -> String {
    let flat: String = body.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = flat.chars().collect();
    if terms.is_empty() {
        return chars.iter().take(100).collect();
    }

    let target = if case_sensitive {
        flat.clone()
    } else {
        flat.to_lowercase()
    };

    let mut first_byte_idx: Option<usize> = None;
    for term in terms {
        let needle = if case_sensitive {
            term.clone()
        } else {
            term.to_lowercase()
        };
        if needle.is_empty() {
            continue;
        }
        if let Some(byte_idx) = target.find(&needle) {
            first_byte_idx = Some(match first_byte_idx {
                Some(prev) => prev.min(byte_idx),
                None => byte_idx,
            });
        }
    }

    let Some(byte_idx) = first_byte_idx else {
        return chars.iter().take(100).collect();
    };

    // Convert byte offset in `target` to char offset safely.
    let char_idx = target[..byte_idx].chars().count().min(chars.len());
    let start = char_idx.saturating_sub(26);
    let end = (char_idx + 82).min(chars.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    for ch in &chars[start..end] {
        out.push(*ch);
    }
    if end < chars.len() {
        out.push('…');
    }
    out
}
