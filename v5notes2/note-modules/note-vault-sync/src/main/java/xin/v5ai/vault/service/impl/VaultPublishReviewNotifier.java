package xin.v5ai.vault.service.impl;

import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RBucket;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import xin.v5ai.common.core.constant.SystemConstants;
import xin.v5ai.common.core.utils.StringUtils;
import xin.v5ai.common.mail.config.properties.MailProperties;
import xin.v5ai.common.mail.core.MailBuilder;
import xin.v5ai.vault.mapper.VaultAdminMapper;

import java.time.Duration;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 发布/分享进入待审状态时异步向管理员发送审批提醒邮件。
 * <p>
 * 优先使用 sys_config 中的 {@code vault.publish.review.notifyAdminEmail}（支持逗号或分号分隔多个收件人），
 * 若留空则自动回退至超级管理员用户邮箱。发送失败仅记日志，绝不阻塞发布主流程。
 */
@Slf4j
@Component
public class VaultPublishReviewNotifier {

    private static final String CONFIG_PREFIX = "vault.";
    private static final String MAIL_COOLDOWN_KEY_PREFIX = "vault:publish:review:mail:";
    private static final String REPORT_COOLDOWN_KEY_PREFIX = "vault:publish:report:mail:";
    private static final Duration MAIL_COOLDOWN_TTL = Duration.ofMinutes(5);
    private static final int MAX_EXCERPT_LEN = 200;
    private static final DateTimeFormatter TIME_FMT =
        DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss").withZone(ZoneId.systemDefault());

    public record ReviewNotifyPayload(
        String ownerType,
        Long ownerId,
        Long userId,
        String title,
        String targetRef,
        String visibility,
        String changeSummary,
        String contentExcerpt,
        Date submittedAt
    ) {
    }

    public record ReportNotifyPayload(
        String ownerType,
        Long ownerId,
        String title,
        String targetRef,
        String pagePath,
        String reasonType,
        String description,
        String reporterIp,
        Date reportedAt
    ) {
    }

    private final VaultAdminMapper adminMapper;
    private final MailProperties mailProperties;
    private final RedissonClient redissonClient;

    @Autowired
    public VaultPublishReviewNotifier(
        VaultAdminMapper adminMapper,
        ObjectProvider<MailProperties> mailPropertiesProvider,
        ObjectProvider<RedissonClient> redissonClientProvider
    ) {
        this(
            adminMapper,
            mailPropertiesProvider != null ? mailPropertiesProvider.getIfAvailable() : null,
            redissonClientProvider != null ? redissonClientProvider.getIfAvailable() : null
        );
    }

    public VaultPublishReviewNotifier(
        VaultAdminMapper adminMapper,
        MailProperties mailProperties,
        RedissonClient redissonClient
    ) {
        this.adminMapper = adminMapper;
        this.mailProperties = mailProperties;
        this.redissonClient = redissonClient;
    }

    @Async
    public void notifyPending(ReviewNotifyPayload payload) {
        if (payload == null || payload.ownerId() == null) {
            return;
        }
        try {
            if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())) {
                log.debug("发布审批邮件跳过：邮件服务未启用 ownerType={}, ownerId={}", payload.ownerType(), payload.ownerId());
                return;
            }
            Map<String, String> cfg = readPublishConfigMap();
            String recipients = resolveRecipients(cfg.get(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL));
            if (StringUtils.isBlank(recipients)) {
                log.warn("发布审批已触发待审，但未配置审批通知邮箱且超级管理员也无邮箱 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            if (!acquireCooldown(payload.ownerType(), payload.ownerId())) {
                log.debug("发布审批邮件处于 5 分钟冷却期，跳过重复发送 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            if (Boolean.TRUE.equals(mailProperties.getDryRun())) {
                log.warn("mail.dry-run=true，跳过发布审批通知邮件。ownerType={}, ownerId={}, to={}",
                    payload.ownerType(), payload.ownerId(), recipients);
                return;
            }

            Map<String, Object> submitter = payload.userId() == null ? null : adminMapper.selectUserBasicById(payload.userId());
            String subject = buildSubject(payload);
            String html = buildHtmlBody(payload, submitter, cfg.get(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL));
            sendHtmlMail(recipients, subject, html);
        } catch (Exception ex) {
            log.warn("发布审批通知邮件发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    @Async
    public void notifyReport(ReportNotifyPayload payload) {
        if (payload == null || payload.ownerId() == null) {
            return;
        }
        try {
            if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())) {
                return;
            }
            Map<String, String> cfg = readPublishConfigMap();
            String recipients = resolveRecipients(cfg.get(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL));
            if (StringUtils.isBlank(recipients)) {
                return;
            }
            if (!acquireCooldown(REPORT_COOLDOWN_KEY_PREFIX, payload.ownerType(), payload.ownerId())) {
                return;
            }
            if (Boolean.TRUE.equals(mailProperties.getDryRun())) {
                log.warn("mail.dry-run=true，跳过内容举报通知邮件。ownerType={}, ownerId={}, to={}",
                    payload.ownerType(), payload.ownerId(), recipients);
                return;
            }
            String typeLabel = "share".equals(payload.ownerType()) ? "单篇分享" : "发布站点";
            String safeTitle = escapeHtml(StringUtils.blankToDefault(payload.title(), "未命名"));
            String subject = "[V5Notes 内容举报] 收到新举报：" + typeLabel + "《" + StringUtils.blankToDefault(payload.title(), "未命名") + "》";
            String timeStr = payload.reportedAt() == null ? "-" : TIME_FMT.format(payload.reportedAt().toInstant());

            StringBuilder sb = new StringBuilder();
            sb.append("<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;line-height:1.6;\">");
            sb.append("<h3 style=\"margin:0 0 12px;color:#b91c1c;\">收到新的公开内容举报</h3>");
            sb.append("<table style=\"border-collapse:collapse;width:100%;max-width:600px;font-size:14px;\">");
            appendRow(sb, "内容类型", escapeHtml(typeLabel));
            appendRow(sb, "标题", safeTitle);
            appendRow(sb, "目标标识", escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-")));
            if (StringUtils.isNotBlank(payload.pagePath())) {
                appendRow(sb, "涉及页面", escapeHtml(payload.pagePath()));
            }
            appendRow(sb, "举报原因", escapeHtml(formatReasonLabel(payload.reasonType())));
            if (StringUtils.isNotBlank(payload.description())) {
                appendRow(sb, "补充说明", escapeHtml(payload.description()));
            }
            appendRow(sb, "举报来源 IP", escapeHtml(StringUtils.blankToDefault(payload.reporterIp(), "-")));
            appendRow(sb, "举报时间", escapeHtml(timeStr));
            sb.append("</table>");
            String baseUrl = StringUtils.trim(cfg.get(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL));
            if (StringUtils.isNotBlank(baseUrl)) {
                String normalizedBase = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
                String reportUrl = normalizedBase + "/vault/publish?tab=reports";
                sb.append("<p style=\"margin-top:16px;\">");
                sb.append("<a href=\"").append(escapeHtml(reportUrl))
                    .append("\" style=\"display:inline-block;padding:8px 18px;background:#dc2626;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;\">前往后台处理举报</a>");
                sb.append("</p>");
            }
            sb.append("</div>");
            sendHtmlMail(recipients, subject, sb.toString());
        } catch (Exception ex) {
            log.warn("内容举报通知邮件发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    private static String formatReasonLabel(String reasonType) {
        if (reasonType == null) return "其他";
        return switch (reasonType) {
            case "illegal" -> "违法违规";
            case "porn" -> "色情低俗";
            case "scam" -> "诈骗引流";
            case "copyright" -> "侵权抄袭";
            default -> "其他";
        };
    }

    protected void sendHtmlMail(String recipients, String subject, String html) {
        MailBuilder.of()
            .to(recipients)
            .subject(subject)
            .html(html)
            .send();
    }

    String resolveRecipients(String configuredEmail) {
        String trimmed = StringUtils.trim(configuredEmail);
        if (StringUtils.isNotBlank(trimmed)) {
            return trimmed;
        }
        Map<String, Object> admin = adminMapper.selectUserBasicById(SystemConstants.SUPER_ADMIN_USER_ID);
        if (admin == null) {
            return null;
        }
        Object email = admin.get("email");
        return email == null ? null : StringUtils.trim(String.valueOf(email));
    }

    private boolean acquireCooldown(String ownerType, Long ownerId) {
        return acquireCooldown(MAIL_COOLDOWN_KEY_PREFIX, ownerType, ownerId);
    }

    private boolean acquireCooldown(String prefix, String ownerType, Long ownerId) {
        if (redissonClient == null) {
            return true;
        }
        try {
            String key = prefix + ownerType + ":" + ownerId;
            RBucket<String> bucket = redissonClient.getBucket(key);
            return bucket.setIfAbsent("1", MAIL_COOLDOWN_TTL);
        } catch (Exception ex) {
            log.warn("邮件冷却键操作异常，降级放行: {}", ex.getMessage());
            return true;
        }
    }

    private Map<String, String> readPublishConfigMap() {
        List<Map<String, Object>> rows = adminMapper.selectSysConfigsByPrefix(CONFIG_PREFIX);
        Map<String, String> map = new HashMap<>();
        if (rows == null) {
            return map;
        }
        for (Map<String, Object> row : rows) {
            if (row == null) continue;
            Object k = row.get("configKey");
            Object v = row.get("configValue");
            if (k != null && v != null) {
                map.put(String.valueOf(k), String.valueOf(v));
            }
        }
        return map;
    }

    private static String buildSubject(ReviewNotifyPayload payload) {
        String typeLabel = "share".equals(payload.ownerType()) ? "单篇分享" : "发布站点";
        String title = StringUtils.blankToDefault(payload.title(), "未命名");
        return "[V5Notes 发布审批] 待审核" + typeLabel + "：《" + title + "》";
    }

    private static String buildHtmlBody(ReviewNotifyPayload payload, Map<String, Object> submitter, String adminBaseUrl) {
        String typeLabel;
        if ("share".equals(payload.ownerType())) {
            typeLabel = "单篇分享";
        } else if ("unlisted".equals(payload.visibility())) {
            typeLabel = "不公开链接站点（unlisted）";
        } else {
            typeLabel = "公开站点（public）";
        }

        String submitterText = formatSubmitter(payload.userId(), submitter);
        String safeTitle = escapeHtml(StringUtils.blankToDefault(payload.title(), "未命名"));
        String safeRef = escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-"));
        String safeSummary = escapeHtml(StringUtils.blankToDefault(payload.changeSummary(), "提交审核"));
        String safeExcerpt = escapeHtml(trimExcerpt(payload.contentExcerpt()));
        String timeStr = payload.submittedAt() == null ? "-" : TIME_FMT.format(payload.submittedAt().toInstant());

        StringBuilder sb = new StringBuilder();
        sb.append("<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;line-height:1.6;\">");
        sb.append("<h3 style=\"margin:0 0 12px;\">有新的发布内容等待审批</h3>");
        sb.append("<table style=\"border-collapse:collapse;width:100%;max-width:600px;font-size:14px;\">");
        appendRow(sb, "内容类型", escapeHtml(typeLabel));
        appendRow(sb, "提交人", escapeHtml(submitterText));
        appendRow(sb, "标题", safeTitle);
        appendRow(sb, "share".equals(payload.ownerType()) ? "笔记路径" : "站点路径", safeRef);
        appendRow(sb, "变更摘要", safeSummary);
        appendRow(sb, "提交时间", escapeHtml(timeStr));
        sb.append("</table>");

        if (StringUtils.isNotBlank(safeExcerpt)) {
            sb.append("<div style=\"margin:14px 0;padding:10px 12px;background:#f9fafb;border-left:3px solid #3b82f6;font-size:13px;color:#4b5563;max-width:576px;\">");
            sb.append("<div style=\"font-weight:600;margin-bottom:4px;color:#374151;\">内容摘录</div>");
            sb.append("<div>").append(safeExcerpt).append("</div>");
            sb.append("</div>");
        }

        String baseUrl = StringUtils.trim(adminBaseUrl);
        if (StringUtils.isNotBlank(baseUrl)) {
            String normalizedBase = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
            String reviewUrl = normalizedBase + "/vault/publish?tab=review";
            sb.append("<p style=\"margin-top:16px;\">");
            sb.append("<a href=\"").append(escapeHtml(reviewUrl))
                .append("\" style=\"display:inline-block;padding:8px 18px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-size:14px;\">前往后台审批</a>");
            sb.append("</p>");
        }
        sb.append("</div>");
        return sb.toString();
    }

    private static void appendRow(StringBuilder sb, String label, String valueHtml) {
        sb.append("<tr>");
        sb.append("<td style=\"padding:6px 12px 6px 0;color:#6b7280;white-space:nowrap;vertical-align:top;\">")
            .append(label).append("：</td>");
        sb.append("<td style=\"padding:6px 0;color:#111827;\">").append(valueHtml).append("</td>");
        sb.append("</tr>");
    }

    private static String formatSubmitter(Long userId, Map<String, Object> submitter) {
        if (submitter == null || submitter.isEmpty()) {
            return userId == null ? "未知用户" : "UID " + userId;
        }
        String userName = stringVal(submitter.get("userName"));
        String nickName = stringVal(submitter.get("nickName"));
        String email = stringVal(submitter.get("email"));
        StringBuilder sb = new StringBuilder();
        if (StringUtils.isNotBlank(nickName)) {
            sb.append(nickName);
            if (StringUtils.isNotBlank(userName) && !nickName.equals(userName)) {
                sb.append(" (").append(userName).append(")");
            }
        } else if (StringUtils.isNotBlank(userName)) {
            sb.append(userName);
        } else {
            sb.append("UID ").append(userId);
        }
        if (StringUtils.isNotBlank(email)) {
            sb.append(" <").append(email).append(">");
        }
        if (userId != null) {
            sb.append(" [ID: ").append(userId).append("]");
        }
        return sb.toString();
    }

    private static String stringVal(Object obj) {
        return obj == null ? null : StringUtils.trim(String.valueOf(obj));
    }

    static String trimExcerpt(String raw) {
        if (StringUtils.isBlank(raw)) {
            return "";
        }
        String plain = raw
            .replace("\r\n", "\n")
            .replaceAll("(?s)^---\\n.*?\\n---\\n?", "")
            .replaceAll("```[\\s\\S]*?```", " ")
            .replaceAll("!\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
            .replaceAll("\\[([^\\]]+)\\]\\([^)]*\\)", "$1")
            .replaceAll("[#>*`_~]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (plain.length() <= MAX_EXCERPT_LEN) {
            return plain;
        }
        return plain.substring(0, MAX_EXCERPT_LEN) + "…";
    }

    private static String escapeHtml(String value) {
        return StringUtils.blankToDefault(value, "")
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&#39;");
    }
}
