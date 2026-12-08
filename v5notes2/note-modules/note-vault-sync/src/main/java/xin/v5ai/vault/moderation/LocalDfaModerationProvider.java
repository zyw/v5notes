package xin.v5ai.vault.moderation;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import xin.v5ai.vault.domain.VaultSensitiveWord;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultSensitiveWordMapper;
import xin.v5ai.vault.service.impl.VaultPublishServiceImpl;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 本地 DFA 敏感词检测提供方（受 sys_config 中 {@code vault.publish.sensitiveWord.enable} 控制）。
 */
@Slf4j
@Component
public class LocalDfaModerationProvider implements VaultContentModerationProvider {

    private final VaultSensitiveWordMapper sensitiveWordMapper;
    private final VaultAdminMapper adminMapper;
    private final DfaSensitiveWordMatcher matcher = new DfaSensitiveWordMatcher();
    private volatile boolean initialized = false;

    public LocalDfaModerationProvider(VaultSensitiveWordMapper sensitiveWordMapper, VaultAdminMapper adminMapper) {
        this.sensitiveWordMapper = sensitiveWordMapper;
        this.adminMapper = adminMapper;
    }

    @Override
    public String name() {
        return "local-dfa";
    }

    @Override
    public int order() {
        return 10;
    }

    @Override
    public ModerationResult moderate(ModerationRequest request) {
        if (request == null || !isEnabled()) {
            return ModerationResult.pass();
        }
        ensureLoaded();
        if (matcher.size() == 0) {
            return ModerationResult.pass();
        }

        DfaSensitiveWordMatcher.MatchReport report = matcher.match(request.title(), request.content());
        if (report.isEmpty()) {
            return ModerationResult.pass();
        }
        String joined = String.join("、", report.matchedTerms());
        if (report.decision() == ModerationDecision.BLOCK) {
            return ModerationResult.block(name(), "发布内容包含违禁敏感词（" + joined + "），已拦截", report.matchedTerms());
        }
        return ModerationResult.review(name(), "命中疑似敏感词（" + joined + "），已转人工审批", report.matchedTerms());
    }

    public synchronized void reload() {
        try {
            List<VaultSensitiveWord> rows = sensitiveWordMapper.selectList(new LambdaQueryWrapper<VaultSensitiveWord>()
                .eq(VaultSensitiveWord::getEnabled, "1"));
            List<DfaSensitiveWordMatcher.WordEntry> entries = new ArrayList<>();
            if (rows != null) {
                for (VaultSensitiveWord row : rows) {
                    if (row.getWord() == null || row.getWord().isBlank()) continue;
                    ModerationDecision decision = "review".equalsIgnoreCase(row.getAction())
                        ? ModerationDecision.REVIEW
                        : ModerationDecision.BLOCK;
                    entries.add(new DfaSensitiveWordMatcher.WordEntry(row.getWord(), decision));
                }
            }
            matcher.rebuild(entries);
            initialized = true;
        } catch (Exception ex) {
            log.warn("加载本地敏感词库失败（将跳过本次重载）: {}", ex.getMessage());
        }
    }

    private void ensureLoaded() {
        if (!initialized) {
            reload();
        }
    }

    private boolean isEnabled() {
        try {
            List<Map<String, Object>> rows = adminMapper.selectSysConfigsByPrefix("vault.");
            if (rows == null) return false;
            for (Map<String, Object> row : rows) {
                if (row == null) continue;
                Object key = row.get("configKey");
                if (VaultPublishServiceImpl.KEY_SENSITIVE_WORD_ENABLE.equals(key)) {
                    Object val = row.get("configValue");
                    if (val == null) return false;
                    String s = String.valueOf(val).trim().toLowerCase(Locale.ROOT);
                    return "true".equals(s) || "1".equals(s) || "y".equals(s);
                }
            }
        } catch (Exception ex) {
            log.warn("读取敏感词拦截开关失败: {}", ex.getMessage());
        }
        return false;
    }
}
