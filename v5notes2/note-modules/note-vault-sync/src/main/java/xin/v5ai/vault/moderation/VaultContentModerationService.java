package xin.v5ai.vault.moderation;

/**
 * 聚合内容安全检测服务入口。
 */
public interface VaultContentModerationService {

    /** 依次调用所有注册的检测提供方，任一返回 BLOCK 立即拦截，存在 REVIEW 则强制转人工待审 */
    ModerationResult moderate(ModerationRequest request);

    /** 热重载本地敏感词库（管理后台增删改敏感词后调用） */
    void reloadLocalDictionary();
}
