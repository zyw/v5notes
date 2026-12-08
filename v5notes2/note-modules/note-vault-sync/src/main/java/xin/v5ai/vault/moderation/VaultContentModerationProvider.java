package xin.v5ai.vault.moderation;

/**
 * 内容安全检测提供方 SPI 接口。
 * <p>
 * 后续对接阿里云内容安全、腾讯云天御/IMS 或自研机审服务时，只需实现本接口并注册为 Spring Bean，
 * {@link CompositeVaultContentModerationService} 会按 {@link #order()} 顺序自动链式执行。
 */
public interface VaultContentModerationProvider {

    /** 提供方标识，如 local-dfa / aliyun-green / tencent-tms */
    String name();

    /** 执行顺序，数值越小越先执行（本地 DFA 默认 10，云厂商建议 100+） */
    default int order() {
        return 100;
    }

    /** 执行文本/附件安全检测 */
    ModerationResult moderate(ModerationRequest request);
}
