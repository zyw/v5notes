package xin.v5ai.vault.moderation;

import java.util.List;

/**
 * 内容安全检测结果。
 */
public record ModerationResult(
    ModerationDecision decision,
    String provider,
    String reason,
    List<String> matchedTerms
) {
    private static final ModerationResult PASS = new ModerationResult(ModerationDecision.PASS, "none", null, List.of());

    public static ModerationResult pass() {
        return PASS;
    }

    public static ModerationResult review(String provider, String reason, List<String> matchedTerms) {
        return new ModerationResult(ModerationDecision.REVIEW, provider, reason, matchedTerms == null ? List.of() : List.copyOf(matchedTerms));
    }

    public static ModerationResult block(String provider, String reason, List<String> matchedTerms) {
        return new ModerationResult(ModerationDecision.BLOCK, provider, reason, matchedTerms == null ? List.of() : List.copyOf(matchedTerms));
    }

    public boolean isBlocked() {
        return decision == ModerationDecision.BLOCK;
    }

    public boolean requiresReview() {
        return decision == ModerationDecision.REVIEW;
    }
}
