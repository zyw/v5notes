package xin.v5ai.vault.moderation;

import java.util.List;

/**
 * 待检测的发布内容上下文（供本地 DFA 及云厂商文本/图片内容安全 SPI 消费）。
 */
public record ModerationRequest(
    String ownerType,
    Long userId,
    String title,
    String content,
    List<AssetSample> assets
) {
    public record AssetSample(String relPath, String mimeType, byte[] bytes) {
    }

    public static ModerationRequest ofText(String ownerType, Long userId, String title, String content) {
        return new ModerationRequest(ownerType, userId, title, content, List.of());
    }
}
