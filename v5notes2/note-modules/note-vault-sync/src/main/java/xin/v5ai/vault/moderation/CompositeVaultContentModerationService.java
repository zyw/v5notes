package xin.v5ai.vault.moderation;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 链式聚合内容安全检测服务。
 * <p>
 * 自动收集容器中所有 {@link VaultContentModerationProvider}（含本地 DFA 及后续扩展的云厂商文本/图片机审 Bean），
 * 按 {@link VaultContentModerationProvider#order()} 顺序依次执行。
 */
@Slf4j
@Service
public class CompositeVaultContentModerationService implements VaultContentModerationService {

    private final List<VaultContentModerationProvider> providers;

    public CompositeVaultContentModerationService(List<VaultContentModerationProvider> providers) {
        if (providers == null || providers.isEmpty()) {
            this.providers = List.of();
        } else {
            this.providers = providers.stream()
                .sorted(Comparator.comparingInt(VaultContentModerationProvider::order))
                .toList();
        }
    }

    @Override
    public ModerationResult moderate(ModerationRequest request) {
        if (request == null || providers.isEmpty()) {
            return ModerationResult.pass();
        }
        List<String> reviewReasons = new ArrayList<>();
        Set<String> reviewTerms = new LinkedHashSet<>();
        String firstReviewProvider = null;

        for (VaultContentModerationProvider provider : providers) {
            try {
                ModerationResult res = provider.moderate(request);
                if (res == null || res.decision() == ModerationDecision.PASS) {
                    continue;
                }
                if (res.isBlocked()) {
                    return res;
                }
                if (res.requiresReview()) {
                    if (firstReviewProvider == null) {
                        firstReviewProvider = res.provider();
                    }
                    if (res.reason() != null && !res.reason().isBlank()) {
                        reviewReasons.add(res.reason());
                    }
                    if (res.matchedTerms() != null) {
                        reviewTerms.addAll(res.matchedTerms());
                    }
                }
            } catch (Exception ex) {
                log.warn("内容安全检测提供方 {} 执行异常（已跳过以避免阻塞发布）: {}", provider.name(), ex.getMessage());
            }
        }

        if (!reviewReasons.isEmpty()) {
            return ModerationResult.review(
                firstReviewProvider != null ? firstReviewProvider : "composite",
                String.join("；", reviewReasons),
                new ArrayList<>(reviewTerms)
            );
        }
        return ModerationResult.pass();
    }

    @Override
    public void reloadLocalDictionary() {
        for (VaultContentModerationProvider provider : providers) {
            if (provider instanceof LocalDfaModerationProvider local) {
                local.reload();
            }
        }
    }
}
