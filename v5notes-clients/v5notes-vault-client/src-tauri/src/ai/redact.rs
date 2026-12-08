/// 发送给大模型前的敏感信息脱敏（无正则重依赖，基于确定性扫描以保证性能与零 ReDoS 风险）。
pub fn redact_sensitive_text(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }

    let mut out = redact_pem_blocks(input);
    out = redact_prefixed_tokens(&out, "sk-ant-", 12);
    out = redact_prefixed_tokens(&out, "sk-proj-", 12);
    out = redact_prefixed_tokens(&out, "sk-", 16);
    out = redact_prefixed_tokens(&out, "ghp_", 16);
    out = redact_prefixed_tokens(&out, "github_pat_", 16);
    out = redact_prefixed_tokens(&out, "AKIA", 16);
    out = redact_prefixed_tokens(&out, "v5m_", 12);
    out = redact_bearer_tokens(&out);
    out = redact_key_value_secrets(&out);
    out
}

fn redact_pem_blocks(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("-----BEGIN ") {
        result.push_str(&rest[..start]);
        let after_start = &rest[start..];
        if let Some(end_marker) = after_start.find("-----END ") {
            let tail = &after_start[end_marker..];
            if let Some(end_line) = tail.find("-----") {
                // Find the closing "-----" after "-----END <TYPE>"
                let after_end_prefix = &tail[end_line + 5..];
                if let Some(closing) = after_end_prefix.find("-----") {
                    result.push_str("[REDACTED:PRIVATE_KEY]");
                    rest = &after_end_prefix[closing + 5..];
                    continue;
                }
            }
        }
        result.push_str("-----BEGIN ");
        rest = &rest[start + "-----BEGIN ".len()..];
    }
    result.push_str(rest);
    result
}

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')
}

fn redact_prefixed_tokens(input: &str, prefix: &str, min_suffix_len: usize) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find(prefix) {
        result.push_str(&rest[..pos]);
        let candidate = &rest[pos + prefix.len()..];
        let suffix_len = candidate
            .as_bytes()
            .iter()
            .take_while(|&&b| is_token_char(b))
            .count();
        if suffix_len >= min_suffix_len {
            result.push_str("[REDACTED:SECRET]");
            rest = &candidate[suffix_len..];
        } else {
            result.push_str(prefix);
            rest = candidate;
        }
    }
    result.push_str(rest);
    result
}

fn redact_bearer_tokens(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    let needle = "Bearer ";
    while let Some(pos) = rest.find(needle) {
        result.push_str(&rest[..pos + needle.len()]);
        let after = &rest[pos + needle.len()..];
        let token_len = after
            .as_bytes()
            .iter()
            .take_while(|&&b| is_token_char(b) || b == b'=' || b == b'+' || b == b'/')
            .count();
        if token_len >= 12 {
            result.push_str("[REDACTED:BEARER]");
            rest = &after[token_len..];
        } else {
            rest = after;
        }
    }
    result.push_str(rest);
    result
}

fn redact_key_value_secrets(input: &str) -> String {
    const KEYS: [&str; 6] = [
        "password",
        "passwd",
        "api_key",
        "apikey",
        "secret_key",
        "access_token",
    ];
    let mut lines = Vec::new();
    for line in input.split_inclusive('\n') {
        let lower = line.to_ascii_lowercase();
        let mut replaced = None;
        for key in KEYS {
            if let Some(idx) = lower.find(key) {
                let after_key = &line[idx + key.len()..];
                let trimmed = after_key.trim_start();
                if let Some(sep_char) = trimmed.chars().next() {
                    if sep_char == '=' || sep_char == ':' {
                        let sep_offset = after_key.len() - trimmed.len() + 1;
                        let prefix = &line[..idx + key.len() + sep_offset];
                        let suffix = if line.ends_with('\n') { "\n" } else { "" };
                        let value_part = trimmed[1..].trim();
                        if value_part.len() >= 4 && !value_part.starts_with("[REDACTED") {
                            replaced = Some(format!("{prefix} [REDACTED:SECRET]{suffix}"));
                            break;
                        }
                    }
                }
            }
        }
        lines.push(replaced.unwrap_or_else(|| line.to_string()));
    }
    lines.concat()
}

#[cfg(test)]
mod tests {
    use super::redact_sensitive_text;

    #[test]
    fn redacts_openai_and_anthropic_keys() {
        let text = "key=sk-1234567890abcdef123456 and sk-ant-api03-abcdefghijklmno";
        let out = redact_sensitive_text(text);
        assert!(!out.contains("sk-1234567890"));
        assert!(!out.contains("sk-ant-api03"));
        assert!(out.contains("[REDACTED:SECRET]"));
    }

    #[test]
    fn redacts_bearer_and_pem() {
        let text = "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\n-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
        let out = redact_sensitive_text(text);
        assert!(out.contains("Bearer [REDACTED:BEARER]"));
        assert!(out.contains("[REDACTED:PRIVATE_KEY]"));
        assert!(!out.contains("eyJhbGci"));
    }

    #[test]
    fn redacts_password_assignments() {
        let text = "db_password: MySuperSecret123\nnormal: hello\n";
        let out = redact_sensitive_text(text);
        assert!(out.contains("db_password: [REDACTED:SECRET]"));
        assert!(out.contains("normal: hello"));
        assert!(!out.contains("MySuperSecret123"));
    }
}
