package xin.v5ai.vault.service.impl;

import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RBucket;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import xin.v5ai.common.core.constant.SystemConstants;
import xin.v5ai.common.core.enums.PushSourceEnum;
import xin.v5ai.common.core.enums.PushTypeEnum;
import xin.v5ai.common.core.utils.StringUtils;
import xin.v5ai.common.mail.config.properties.MailProperties;
import xin.v5ai.common.mail.core.MailBuilder;
import xin.v5ai.system.api.MessageService;
import xin.v5ai.system.api.domain.PushPayloadDTO;
import xin.v5ai.vault.mapper.VaultAdminMapper;

import java.time.Duration;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * 发布/分享进入待审状态或收到内容举报时，异步向管理员发送站内系统通知（在线实时推送 + 离线未读消息盒子）与提醒邮件。
 * <p>
 * 站内通知面向所有拥有审批/举报处置权限的在用管理员（含超级管理员），通过 {@link MessageService#publishMessage}
 * 落库并实时推送，不依赖邮件开关；邮件优先使用 sys_config 中的 {@code vault.publish.review.notifyAdminEmail}
 * （支持逗号或分号分隔多个收件人），留空则回退超级管理员用户邮箱。发送失败仅记日志，绝不阻塞发布主流程。
 */
@Slf4j
@Component
public class VaultPublishReviewNotifier {

    private static final String CONFIG_PREFIX = "vault.";
    private static final String PERM_PUBLISH_REVIEW = "vault:publish:review";
    private static final String PERM_PUBLISH_REPORT = "vault:publish:report";
    private static final String MAIL_COOLDOWN_KEY_PREFIX = "vault:publish:review:mail:";
    private static final String REPORT_COOLDOWN_KEY_PREFIX = "vault:publish:report:mail:";
    private static final String NOTICE_COOLDOWN_KEY_PREFIX = "vault:publish:review:notice:";
    private static final String REPORT_NOTICE_COOLDOWN_KEY_PREFIX = "vault:publish:report:notice:";
    private static final Duration MAIL_COOLDOWN_TTL = Duration.ofMinutes(5);
    private static final Duration NOTICE_COOLDOWN_TTL = Duration.ofSeconds(30);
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

    public record ReviewResultNotifyPayload(
        String ownerType,
        Long ownerId,
        Long authorUserId,
        String title,
        String targetRef,
        String action,
        String reason,
        Date decidedAt
    ) {
    }

    public record UserBanNotifyPayload(
        Long authorUserId,
        boolean banned,
        String reason,
        Date banUntil,
        boolean takedownExisting,
        Date decidedAt
    ) {
    }

    private final VaultAdminMapper adminMapper;
    private final MailProperties mailProperties;
    private final RedissonClient redissonClient;
    private final MessageService messageService;

    @Autowired
    public VaultPublishReviewNotifier(
        VaultAdminMapper adminMapper,
        ObjectProvider<MailProperties> mailPropertiesProvider,
        ObjectProvider<RedissonClient> redissonClientProvider,
        ObjectProvider<MessageService> messageServiceProvider
    ) {
        this(
            adminMapper,
            mailPropertiesProvider != null ? mailPropertiesProvider.getIfAvailable() : null,
            redissonClientProvider != null ? redissonClientProvider.getIfAvailable() : null,
            messageServiceProvider != null ? messageServiceProvider.getIfAvailable() : null
        );
    }

    public VaultPublishReviewNotifier(
        VaultAdminMapper adminMapper,
        MailProperties mailProperties,
        RedissonClient redissonClient
    ) {
        this(adminMapper, mailProperties, redissonClient, null);
    }

    public VaultPublishReviewNotifier(
        VaultAdminMapper adminMapper,
        MailProperties mailProperties,
        RedissonClient redissonClient,
        MessageService messageService
    ) {
        this.adminMapper = adminMapper;
        this.mailProperties = mailProperties;
        this.redissonClient = redissonClient;
        this.messageService = messageService;
    }

    @Async
    public void notifyPending(ReviewNotifyPayload payload) {
        if (payload == null || payload.ownerId() == null) {
            return;
        }
        Map<String, Object> submitter = null;
        try {
            submitter = payload.userId() == null ? null : adminMapper.selectUserBasicById(payload.userId());
        } catch (Exception ex) {
            log.warn("查询发布审批提交人信息失败 userId={}, err={}", payload.userId(), ex.getMessage());
        }

        // 1. 站内系统消息通知（在线实时推送 + 离线落库未读），不依赖邮件服务配置
        sendPendingSystemNotice(payload, submitter);

        // 2. 邮件提醒
        String cooldownKey = MAIL_COOLDOWN_KEY_PREFIX + payload.ownerType() + ":" + payload.ownerId();
        boolean cooldownAcquired = false;
        try {
            if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())) {
                log.warn("发布审批邮件跳过：邮件服务未启用（mail.enabled=false）ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            Map<String, String> cfg = readPublishConfigMap();
            String recipients = resolveRecipients(cfg.get(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL));
            if (StringUtils.isBlank(recipients)) {
                log.warn("发布审批已触发待审，但未配置审批通知邮箱且超级管理员也无邮箱 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            if (Boolean.TRUE.equals(mailProperties.getDryRun())) {
                log.warn("mail.dry-run=true，跳过发布审批通知邮件。ownerType={}, ownerId={}, to={}",
                    payload.ownerType(), payload.ownerId(), recipients);
                return;
            }
            if (!acquireCooldownKey(cooldownKey, MAIL_COOLDOWN_TTL)) {
                log.info("发布审批邮件处于 5 分钟冷却期，跳过重复发送 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            cooldownAcquired = true;

            String subject = buildSubject(payload);
            String html = buildHtmlBody(payload, submitter, cfg.get(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL));
            sendHtmlMail(recipients, subject, html);
            log.info("发布审批通知邮件已发送 ownerType={}, ownerId={}, to={}",
                payload.ownerType(), payload.ownerId(), recipients);
        } catch (Exception ex) {
            if (cooldownAcquired) {
                releaseCooldownKey(cooldownKey);
            }
            log.warn("发布审批通知邮件发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    @Async
    public void notifyReport(ReportNotifyPayload payload) {
        if (payload == null || payload.ownerId() == null) {
            return;
        }

        // 1. 站内系统消息通知（在线实时推送 + 离线落库未读）
        sendReportSystemNotice(payload);

        // 2. 邮件提醒
        String cooldownKey = REPORT_COOLDOWN_KEY_PREFIX + payload.ownerType() + ":" + payload.ownerId();
        boolean cooldownAcquired = false;
        try {
            if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())) {
                log.warn("内容举报邮件跳过：邮件服务未启用（mail.enabled=false）ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            Map<String, String> cfg = readPublishConfigMap();
            String recipients = resolveRecipients(cfg.get(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL));
            if (StringUtils.isBlank(recipients)) {
                log.warn("内容举报已提交，但未配置通知邮箱且超级管理员也无邮箱 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            if (Boolean.TRUE.equals(mailProperties.getDryRun())) {
                log.warn("mail.dry-run=true，跳过内容举报通知邮件。ownerType={}, ownerId={}, to={}",
                    payload.ownerType(), payload.ownerId(), recipients);
                return;
            }
            if (!acquireCooldownKey(cooldownKey, MAIL_COOLDOWN_TTL)) {
                log.info("内容举报邮件处于 5 分钟冷却期，跳过重复发送 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            cooldownAcquired = true;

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
            log.info("内容举报通知邮件已发送 ownerType={}, ownerId={}, to={}",
                payload.ownerType(), payload.ownerId(), recipients);
        } catch (Exception ex) {
            if (cooldownAcquired) {
                releaseCooldownKey(cooldownKey);
            }
            log.warn("内容举报通知邮件发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    @Async
    public void notifyReviewResult(ReviewResultNotifyPayload payload) {
        if (payload == null || payload.authorUserId() == null || payload.ownerId() == null) {
            return;
        }
        String typeLabel = "share".equals(payload.ownerType()) ? "单篇分享" : "发布站点";
        String title = StringUtils.blankToDefault(payload.title(), "未命名");
        String action = StringUtils.blankToDefault(payload.action(), "approve").toLowerCase(Locale.ROOT);
        String reason = StringUtils.trim(payload.reason());

        String statusLabel = switch (action) {
            case "approve" -> "已通过审核";
            case "takedown" -> "因举报被下架";
            default -> "审核未通过";
        };
        String message = typeLabel + "《" + title + "》" + statusLabel
            + (StringUtils.isNotBlank(reason) && !"approve".equals(action) ? "：" + reason : "");

        // 1. 站内系统消息推送给作者
        if (messageService != null) {
            try {
                String refLabel = "share".equals(payload.ownerType()) ? "笔记路径" : "站点路径";
                StringBuilder detail = new StringBuilder();
                detail.append(refLabel).append("：")
                    .append(escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-")));
                if (StringUtils.isNotBlank(reason) && !"approve".equals(action)) {
                    detail.append(" · 原因：").append(escapeHtml(reason));
                }

                Map<String, Object> data = new LinkedHashMap<>();
                data.put("bizType", "vault_publish_review_result");
                data.put("ownerType", payload.ownerType());
                data.put("ownerId", String.valueOf(payload.ownerId()));
                data.put("action", action);
                data.put("title", title);
                data.put("targetRef", payload.targetRef());
                if (StringUtils.isNotBlank(reason)) {
                    data.put("reason", reason);
                }
                data.put("noticeContent", detail.toString());

                PushPayloadDTO pushPayload = PushPayloadDTO.of(
                    PushTypeEnum.MESSAGE,
                    PushSourceEnum.BACKEND,
                    message,
                    data,
                    "/vault/publish"
                );
                messageService.publishMessage(List.of(payload.authorUserId()), pushPayload);
                log.info("发布审核结果站内通知已推送 authorUserId={}, ownerType={}, ownerId={}, action={}",
                    payload.authorUserId(), payload.ownerType(), payload.ownerId(), action);
            } catch (Exception ex) {
                log.warn("发布审核结果站内通知发送失败 authorUserId={}, ownerType={}, ownerId={}, err={}",
                    payload.authorUserId(), payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
            }
        }

        // 2. 邮件通知作者（若开启邮件服务且作者已绑定邮箱）
        sendAuthorReviewResultMail(payload, typeLabel, title, action, statusLabel, reason);
    }

    @Async
    public void notifyUserPublishBan(UserBanNotifyPayload payload) {
        if (payload == null || payload.authorUserId() == null) {
            return;
        }
        String reason = StringUtils.trim(payload.reason());
        String untilStr = payload.banUntil() == null ? "永久" : TIME_FMT.format(payload.banUntil().toInstant());
        String message = payload.banned()
            ? "你的发布与分享权限已被管理员禁用（期限：" + untilStr + "）"
                + (StringUtils.isNotBlank(reason) ? "：" + reason : "")
            : "你的发布与分享权限已恢复正常";

        if (messageService != null) {
            try {
                StringBuilder detail = new StringBuilder();
                if (payload.banned()) {
                    detail.append("封禁期限：").append(escapeHtml(untilStr));
                    if (StringUtils.isNotBlank(reason)) {
                        detail.append(" · 原因：").append(escapeHtml(reason));
                    }
                    if (payload.takedownExisting()) {
                        detail.append(" · 已同步下架存量公开内容");
                    }
                } else {
                    detail.append("你现在可以正常使用单篇分享与站点发布功能");
                }

                Map<String, Object> data = new LinkedHashMap<>();
                data.put("bizType", "vault_publish_ban");
                data.put("banned", payload.banned());
                if (StringUtils.isNotBlank(reason)) {
                    data.put("reason", reason);
                }
                if (payload.banUntil() != null) {
                    data.put("banUntil", payload.banUntil().getTime());
                }
                data.put("noticeContent", detail.toString());

                PushPayloadDTO pushPayload = PushPayloadDTO.of(
                    PushTypeEnum.MESSAGE,
                    PushSourceEnum.BACKEND,
                    message,
                    data,
                    "/vault/publish"
                );
                messageService.publishMessage(List.of(payload.authorUserId()), pushPayload);
                log.info("发布权限变更站内通知已推送 authorUserId={}, banned={}",
                    payload.authorUserId(), payload.banned());
            } catch (Exception ex) {
                log.warn("发布权限变更站内通知发送失败 authorUserId={}, banned={}, err={}",
                    payload.authorUserId(), payload.banned(), ex.getMessage(), ex);
            }
        }

        sendAuthorBanMail(payload, reason, untilStr);
    }

    private void sendAuthorReviewResultMail(ReviewResultNotifyPayload payload, String typeLabel, String title,
                                            String action, String statusLabel, String reason) {
        if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())
            || Boolean.TRUE.equals(mailProperties.getDryRun())) {
            return;
        }
        try {
            String authorEmail = resolveUserEmail(payload.authorUserId());
            if (StringUtils.isBlank(authorEmail)) {
                return;
            }
            String subject = "[V5Notes 发布通知] 你的" + typeLabel + "《" + title + "》" + statusLabel;
            String timeStr = payload.decidedAt() == null ? "-" : TIME_FMT.format(payload.decidedAt().toInstant());
            String headingColor = "approve".equals(action) ? "#15803d" : "#b91c1c";

            StringBuilder sb = new StringBuilder();
            sb.append("<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;line-height:1.6;\">");
            sb.append("<h3 style=\"margin:0 0 12px;color:").append(headingColor).append(";\">")
                .append(escapeHtml(typeLabel + statusLabel)).append("</h3>");
            sb.append("<table style=\"border-collapse:collapse;width:100%;max-width:600px;font-size:14px;\">");
            appendRow(sb, "内容类型", escapeHtml(typeLabel));
            appendRow(sb, "标题", escapeHtml(title));
            appendRow(sb, "share".equals(payload.ownerType()) ? "笔记路径" : "站点路径",
                escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-")));
            appendRow(sb, "处理结果", escapeHtml(statusLabel));
            if (StringUtils.isNotBlank(reason) && !"approve".equals(action)) {
                appendRow(sb, "说明原因", escapeHtml(reason));
            }
            appendRow(sb, "处理时间", escapeHtml(timeStr));
            sb.append("</table>");
            sb.append("</div>");
            sendHtmlMail(authorEmail, subject, sb.toString());
            log.info("发布审核结果邮件已发送 authorUserId={}, ownerType={}, ownerId={}, to={}",
                payload.authorUserId(), payload.ownerType(), payload.ownerId(), authorEmail);
        } catch (Exception ex) {
            log.warn("发布审核结果邮件发送失败 authorUserId={}, ownerType={}, ownerId={}, err={}",
                payload.authorUserId(), payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    private void sendAuthorBanMail(UserBanNotifyPayload payload, String reason, String untilStr) {
        if (mailProperties == null || !Boolean.TRUE.equals(mailProperties.getEnabled())
            || Boolean.TRUE.equals(mailProperties.getDryRun())) {
            return;
        }
        try {
            String authorEmail = resolveUserEmail(payload.authorUserId());
            if (StringUtils.isBlank(authorEmail)) {
                return;
            }
            String subject = payload.banned()
                ? "[V5Notes 账号通知] 你的发布与分享权限已被禁用"
                : "[V5Notes 账号通知] 你的发布与分享权限已恢复";
            String timeStr = payload.decidedAt() == null ? "-" : TIME_FMT.format(payload.decidedAt().toInstant());
            String headingColor = payload.banned() ? "#b91c1c" : "#15803d";

            StringBuilder sb = new StringBuilder();
            sb.append("<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;line-height:1.6;\">");
            sb.append("<h3 style=\"margin:0 0 12px;color:").append(headingColor).append(";\">")
                .append(payload.banned() ? "发布与分享权限已禁用" : "发布与分享权限已恢复").append("</h3>");
            sb.append("<table style=\"border-collapse:collapse;width:100%;max-width:600px;font-size:14px;\">");
            if (payload.banned()) {
                appendRow(sb, "封禁期限", escapeHtml(untilStr));
                if (StringUtils.isNotBlank(reason)) {
                    appendRow(sb, "封禁原因", escapeHtml(reason));
                }
                if (payload.takedownExisting()) {
                    appendRow(sb, "存量内容", "已同步下架所有公开分享与发布站点");
                }
            } else {
                appendRow(sb, "当前状态", "已恢复正常，可重新发起单篇分享与站点发布");
            }
            appendRow(sb, "处理时间", escapeHtml(timeStr));
            sb.append("</table>");
            sb.append("</div>");
            sendHtmlMail(authorEmail, subject, sb.toString());
            log.info("发布权限变更邮件已发送 authorUserId={}, banned={}, to={}",
                payload.authorUserId(), payload.banned(), authorEmail);
        } catch (Exception ex) {
            log.warn("发布权限变更邮件发送失败 authorUserId={}, banned={}, err={}",
                payload.authorUserId(), payload.banned(), ex.getMessage(), ex);
        }
    }

    private String resolveUserEmail(Long userId) {
        if (userId == null) {
            return null;
        }
        Map<String, Object> user = adminMapper.selectUserBasicById(userId);
        if (user == null) {
            return null;
        }
        return stringVal(mapGetIgnoreCase(user, "email"));
    }

    private void sendPendingSystemNotice(ReviewNotifyPayload payload, Map<String, Object> submitter) {
        if (messageService == null) {
            return;
        }
        String noticeKey = NOTICE_COOLDOWN_KEY_PREFIX + payload.ownerType() + ":" + payload.ownerId();
        boolean cooldownAcquired = false;
        try {
            if (!acquireCooldownKey(noticeKey, NOTICE_COOLDOWN_TTL)) {
                log.debug("发布审批站内通知处于防抖冷却期，跳过重复推送 ownerType={}, ownerId={}",
                    payload.ownerType(), payload.ownerId());
                return;
            }
            cooldownAcquired = true;
            List<Long> adminUserIds = resolveAdminUserIds(PERM_PUBLISH_REVIEW);
            String typeLabel = "share".equals(payload.ownerType()) ? "单篇分享" : "发布站点";
            String title = StringUtils.blankToDefault(payload.title(), "未命名");
            String submitterShort = formatSubmitterShort(payload.userId(), submitter);
            String message = "待审批" + typeLabel + "：《" + title + "》（提交人：" + submitterShort + "）";

            String summary = StringUtils.blankToDefault(payload.changeSummary(), "提交审核");
            String refLabel = "share".equals(payload.ownerType()) ? "笔记路径" : "站点路径";
            String detail = refLabel + "：" + escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-"))
                + " · " + escapeHtml(summary);

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("bizType", "vault_publish_review");
            data.put("ownerType", payload.ownerType());
            data.put("ownerId", String.valueOf(payload.ownerId()));
            data.put("targetRef", payload.targetRef());
            data.put("noticeContent", detail);

            PushPayloadDTO pushPayload = PushPayloadDTO.of(
                PushTypeEnum.MESSAGE,
                PushSourceEnum.BACKEND,
                message,
                data,
                "/vault/publish?tab=reviews"
            );
            messageService.publishMessage(adminUserIds, pushPayload);
            log.info("发布审批站内系统通知已推送 ownerType={}, ownerId={}, receivers={}",
                payload.ownerType(), payload.ownerId(), adminUserIds.size());
        } catch (Exception ex) {
            if (cooldownAcquired) {
                releaseCooldownKey(noticeKey);
            }
            log.warn("发布审批站内系统通知发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    private void sendReportSystemNotice(ReportNotifyPayload payload) {
        if (messageService == null) {
            return;
        }
        String noticeKey = REPORT_NOTICE_COOLDOWN_KEY_PREFIX + payload.ownerType() + ":" + payload.ownerId();
        boolean cooldownAcquired = false;
        try {
            if (!acquireCooldownKey(noticeKey, NOTICE_COOLDOWN_TTL)) {
                return;
            }
            cooldownAcquired = true;
            List<Long> adminUserIds = resolveAdminUserIds(PERM_PUBLISH_REPORT);
            String typeLabel = "share".equals(payload.ownerType()) ? "单篇分享" : "发布站点";
            String title = StringUtils.blankToDefault(payload.title(), "未命名");
            String reason = formatReasonLabel(payload.reasonType());
            String message = "收到内容举报：" + typeLabel + "《" + title + "》（原因：" + reason + "）";

            String detail = "目标：" + escapeHtml(StringUtils.blankToDefault(payload.targetRef(), "-"))
                + (StringUtils.isNotBlank(payload.description()) ? " · " + escapeHtml(payload.description()) : "");

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("bizType", "vault_publish_report");
            data.put("ownerType", payload.ownerType());
            data.put("ownerId", String.valueOf(payload.ownerId()));
            data.put("reasonType", payload.reasonType());
            data.put("noticeContent", detail);

            PushPayloadDTO pushPayload = PushPayloadDTO.of(
                PushTypeEnum.MESSAGE,
                PushSourceEnum.BACKEND,
                message,
                data,
                "/vault/publish?tab=reports"
            );
            messageService.publishMessage(adminUserIds, pushPayload);
            log.info("内容举报站内系统通知已推送 ownerType={}, ownerId={}, receivers={}",
                payload.ownerType(), payload.ownerId(), adminUserIds.size());
        } catch (Exception ex) {
            if (cooldownAcquired) {
                releaseCooldownKey(noticeKey);
            }
            log.warn("内容举报站内系统通知发送失败 ownerType={}, ownerId={}, err={}",
                payload.ownerType(), payload.ownerId(), ex.getMessage(), ex);
        }
    }

    List<Long> resolveAdminUserIds(String perm) {
        try {
            List<Long> ids = adminMapper.selectAdminUserIdsByPermission(perm, SystemConstants.SUPER_ADMIN_USER_ID);
            if (ids != null && !ids.isEmpty()) {
                return ids;
            }
        } catch (Exception ex) {
            log.warn("按权限查询管理员用户列表失败 perm={}, 回退至超级管理员: {}", perm, ex.getMessage());
        }
        return List.of(SystemConstants.SUPER_ADMIN_USER_ID);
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
        return stringVal(mapGetIgnoreCase(admin, "email"));
    }

    private boolean acquireCooldownKey(String key, Duration ttl) {
        if (redissonClient == null) {
            return true;
        }
        try {
            RBucket<String> bucket = redissonClient.getBucket(key);
            return bucket.setIfAbsent("1", ttl);
        } catch (Exception ex) {
            log.warn("通知冷却键操作异常，降级放行 key={}: {}", key, ex.getMessage());
            return true;
        }
    }

    private void releaseCooldownKey(String key) {
        if (redissonClient == null) {
            return;
        }
        try {
            redissonClient.getBucket(key).delete();
        } catch (Exception ex) {
            log.debug("释放通知冷却键异常 key={}: {}", key, ex.getMessage());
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
            Object k = mapGetIgnoreCase(row, "configKey", "config_key");
            Object v = mapGetIgnoreCase(row, "configValue", "config_value");
            if (k != null && v != null) {
                map.put(String.valueOf(k), String.valueOf(v));
            }
        }
        return map;
    }

    private static Object mapGetIgnoreCase(Map<String, Object> map, String... candidates) {
        if (map == null || map.isEmpty() || candidates == null) {
            return null;
        }
        for (String key : candidates) {
            if (map.containsKey(key)) {
                return map.get(key);
            }
            String lower = key.toLowerCase(java.util.Locale.ROOT);
            if (map.containsKey(lower)) {
                return map.get(lower);
            }
        }
        for (Map.Entry<String, Object> entry : map.entrySet()) {
            if (entry.getKey() == null) continue;
            for (String key : candidates) {
                if (entry.getKey().equalsIgnoreCase(key)) {
                    return entry.getValue();
                }
            }
        }
        return null;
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

    private static String formatSubmitterShort(Long userId, Map<String, Object> submitter) {
        if (submitter == null || submitter.isEmpty()) {
            return userId == null ? "未知用户" : "UID " + userId;
        }
        String nickName = stringVal(mapGetIgnoreCase(submitter, "nickName", "nick_name"));
        String userName = stringVal(mapGetIgnoreCase(submitter, "userName", "user_name"));
        if (StringUtils.isNotBlank(nickName)) {
            return nickName;
        }
        if (StringUtils.isNotBlank(userName)) {
            return userName;
        }
        return userId == null ? "未知用户" : "UID " + userId;
    }

    private static String formatSubmitter(Long userId, Map<String, Object> submitter) {
        if (submitter == null || submitter.isEmpty()) {
            return userId == null ? "未知用户" : "UID " + userId;
        }
        String userName = stringVal(mapGetIgnoreCase(submitter, "userName", "user_name"));
        String nickName = stringVal(mapGetIgnoreCase(submitter, "nickName", "nick_name"));
        String email = stringVal(mapGetIgnoreCase(submitter, "email"));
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
