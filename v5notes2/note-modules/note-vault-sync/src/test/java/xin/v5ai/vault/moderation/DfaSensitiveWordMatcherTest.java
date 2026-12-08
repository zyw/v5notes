package xin.v5ai.vault.moderation;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DfaSensitiveWordMatcherTest {

    @Test
    void matchesExactAndCaseInsensitiveWords() {
        DfaSensitiveWordMatcher matcher = new DfaSensitiveWordMatcher();
        matcher.rebuild(List.of(
            new DfaSensitiveWordMatcher.WordEntry("违禁品", ModerationDecision.BLOCK),
            new DfaSensitiveWordMatcher.WordEntry("BadWord", ModerationDecision.REVIEW)
        ));

        assertEquals(2, matcher.size());

        DfaSensitiveWordMatcher.MatchReport clean = matcher.match("正常的技术笔记标题", "这是一段合法内容");
        assertEquals(ModerationDecision.PASS, clean.decision());
        assertTrue(clean.isEmpty());

        DfaSensitiveWordMatcher.MatchReport reviewHit = matcher.match("Title", "contains badword here");
        assertEquals(ModerationDecision.REVIEW, reviewHit.decision());
        assertEquals(List.of("BadWord"), reviewHit.matchedTerms());

        DfaSensitiveWordMatcher.MatchReport blockHit = matcher.match("售卖违禁品公告", "");
        assertEquals(ModerationDecision.BLOCK, blockHit.decision());
        assertEquals(List.of("违禁品"), blockHit.matchedTerms());
    }

    @Test
    void matchesFullWidthAndSeparatorObfuscation() {
        DfaSensitiveWordMatcher matcher = new DfaSensitiveWordMatcher();
        matcher.rebuild(List.of(
            new DfaSensitiveWordMatcher.WordEntry("博彩代理", ModerationDecision.BLOCK),
            new DfaSensitiveWordMatcher.WordEntry("vpn", ModerationDecision.REVIEW)
        ));

        DfaSensitiveWordMatcher.MatchReport sepHit = matcher.match("欢迎咨询 博 彩.代_理 渠道");
        assertEquals(ModerationDecision.BLOCK, sepHit.decision());
        assertTrue(sepHit.matchedTerms().contains("博彩代理"));

        // 全角字符 ＶＰＮ 应被归一化为 vpn
        DfaSensitiveWordMatcher.MatchReport fullWidthHit = matcher.match("免费高速\uFF36\uFF30\uFF2E节点");
        assertEquals(ModerationDecision.REVIEW, fullWidthHit.decision());
        assertTrue(fullWidthHit.matchedTerms().contains("vpn"));
    }

    @Test
    void blockTakesPrecedenceOverReview() {
        DfaSensitiveWordMatcher matcher = new DfaSensitiveWordMatcher();
        matcher.rebuild(List.of(
            new DfaSensitiveWordMatcher.WordEntry("疑似词", ModerationDecision.REVIEW),
            new DfaSensitiveWordMatcher.WordEntry("高危词", ModerationDecision.BLOCK)
        ));

        DfaSensitiveWordMatcher.MatchReport both = matcher.match("先出现疑似词，再出现高危词");
        assertEquals(ModerationDecision.BLOCK, both.decision());
        assertEquals(List.of("高危词"), both.matchedTerms());
        assertFalse(both.isEmpty());
    }

    @Test
    void compositeServiceChainsProvidersAndSurvivesProviderFailure() {
        VaultContentModerationProvider failingProvider = new VaultContentModerationProvider() {
            @Override
            public String name() {
                return "broken-cloud";
            }

            @Override
            public int order() {
                return 5;
            }

            @Override
            public ModerationResult moderate(ModerationRequest request) {
                throw new RuntimeException("simulated network timeout");
            }
        };

        VaultContentModerationProvider reviewProvider = new VaultContentModerationProvider() {
            @Override
            public String name() {
                return "cloud-review";
            }

            @Override
            public int order() {
                return 20;
            }

            @Override
            public ModerationResult moderate(ModerationRequest request) {
                return ModerationResult.review(name(), "疑似灰产引流", List.of("引流"));
            }
        };

        VaultContentModerationProvider blockProvider = new VaultContentModerationProvider() {
            @Override
            public String name() {
                return "cloud-block";
            }

            @Override
            public int order() {
                return 30;
            }

            @Override
            public ModerationResult moderate(ModerationRequest request) {
                return ModerationResult.block(name(), "命中涉政高危规则", List.of("涉政"));
            }
        };

        CompositeVaultContentModerationService reviewOnly = new CompositeVaultContentModerationService(
            List.of(reviewProvider, failingProvider), null);
        ModerationResult r1 = reviewOnly.moderate(ModerationRequest.ofText("share", 1L, "t", "body"));
        assertTrue(r1.requiresReview());
        assertEquals("cloud-review", r1.provider());

        CompositeVaultContentModerationService withBlock = new CompositeVaultContentModerationService(
            List.of(blockProvider, reviewProvider, failingProvider), null);
        ModerationResult r2 = withBlock.moderate(ModerationRequest.ofText("share", 1L, "t", "body"));
        assertTrue(r2.isBlocked());
        assertEquals("cloud-block", r2.provider());
    }
}
