package xin.v5ai.vault.moderation;

/**
 * 发布内容安全机审/敏感词检测结论。
 */
public enum ModerationDecision {
    /** 放行 */
    PASS,
    /** 疑似风险：强制转人工待审 */
    REVIEW,
    /** 高危违规：直接拒绝发布 */
    BLOCK
}
