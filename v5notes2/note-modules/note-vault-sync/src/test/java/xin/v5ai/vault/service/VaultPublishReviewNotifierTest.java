package xin.v5ai.vault.service;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import xin.v5ai.common.core.constant.SystemConstants;
import xin.v5ai.common.core.enums.PushSourceEnum;
import xin.v5ai.common.core.enums.PushTypeEnum;
import xin.v5ai.system.api.MessageService;
import xin.v5ai.system.api.domain.PushPayloadDTO;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.service.impl.VaultPublishReviewNotifier;

import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class VaultPublishReviewNotifierTest {

    @Test
    void notifyPendingPublishesSiteNoticeToAdmins() {
        VaultAdminMapper adminMapper = mock(VaultAdminMapper.class);
        MessageService messageService = mock(MessageService.class);
        when(adminMapper.selectAdminUserIdsByPermission("vault:publish:review", SystemConstants.SUPER_ADMIN_USER_ID))
            .thenReturn(List.of(1L, 102L));

        VaultPublishReviewNotifier notifier = new VaultPublishReviewNotifier(adminMapper, null, null, messageService);
        notifier.notifyPending(new VaultPublishReviewNotifier.ReviewNotifyPayload(
            "share",
            88L,
            2001L,
            "测试笔记",
            "测试目录/测试笔记.md",
            null,
            "首次分享",
            "正文摘录",
            new Date()
        ));

        ArgumentCaptor<PushPayloadDTO> payloadCaptor = ArgumentCaptor.forClass(PushPayloadDTO.class);
        verify(messageService).publishMessage(eq(List.of(1L, 102L)), payloadCaptor.capture());

        PushPayloadDTO payload = payloadCaptor.getValue();
        assertEquals(PushTypeEnum.MESSAGE.getType(), payload.getType());
        assertEquals(PushSourceEnum.BACKEND.getSource(), payload.getSource());
        assertEquals("/vault/publish?tab=reviews", payload.getPath());
        assertTrue(payload.getMessage().contains("测试笔记"));

        Map<?, ?> data = assertInstanceOf(Map.class, payload.getData());
        assertEquals("vault_publish_review", data.get("bizType"));
        assertEquals("share", data.get("ownerType"));
        assertEquals("88", data.get("ownerId"));
    }

    @Test
    void notifyReportPublishesSiteNoticeToAdminsEvenWithoutMail() {
        VaultAdminMapper adminMapper = mock(VaultAdminMapper.class);
        MessageService messageService = mock(MessageService.class);
        when(adminMapper.selectAdminUserIdsByPermission("vault:publish:report", SystemConstants.SUPER_ADMIN_USER_ID))
            .thenReturn(List.of(1L, 102L));

        VaultPublishReviewNotifier notifier = new VaultPublishReviewNotifier(adminMapper, null, null, messageService);
        notifier.notifyReport(new VaultPublishReviewNotifier.ReportNotifyPayload(
            "share",
            99L,
            "公司文件记录",
            "docs/secret.md",
            null,
            "illegal",
            "包含违规信息",
            "127.0.0.1",
            new Date()
        ));

        ArgumentCaptor<PushPayloadDTO> payloadCaptor = ArgumentCaptor.forClass(PushPayloadDTO.class);
        verify(messageService).publishMessage(eq(List.of(1L, 102L)), payloadCaptor.capture());

        PushPayloadDTO payload = payloadCaptor.getValue();
        assertEquals(PushTypeEnum.MESSAGE.getType(), payload.getType());
        assertEquals(PushSourceEnum.BACKEND.getSource(), payload.getSource());
        assertEquals("/vault/publish?tab=reports", payload.getPath());
        assertTrue(payload.getMessage().contains("公司文件记录"));
        assertTrue(payload.getMessage().contains("违法违规"));

        Map<?, ?> data = assertInstanceOf(Map.class, payload.getData());
        assertEquals("vault_publish_report", data.get("bizType"));
        assertEquals("share", data.get("ownerType"));
        assertEquals("99", data.get("ownerId"));
    }

    @Test
    void notifyReviewResultDoesNotPublishSiteNoticeToClientAuthor() {
        VaultAdminMapper adminMapper = mock(VaultAdminMapper.class);
        MessageService messageService = mock(MessageService.class);

        VaultPublishReviewNotifier notifier = new VaultPublishReviewNotifier(adminMapper, null, null, messageService);
        notifier.notifyReviewResult(new VaultPublishReviewNotifier.ReviewResultNotifyPayload(
            "share",
            108L,
            2001L,
            "周报整理",
            "work/weekly.md",
            "reject",
            "包含敏感内容",
            new Date()
        ));

        verify(messageService, never()).publishMessage(anyList(), any());
    }

    @Test
    void notifyUserPublishBanDoesNotPublishSiteNoticeToClientAuthor() {
        VaultAdminMapper adminMapper = mock(VaultAdminMapper.class);
        MessageService messageService = mock(MessageService.class);

        VaultPublishReviewNotifier notifier = new VaultPublishReviewNotifier(adminMapper, null, null, messageService);
        notifier.notifyUserPublishBan(new VaultPublishReviewNotifier.UserBanNotifyPayload(
            3002L,
            true,
            "多次违规发布",
            null,
            true,
            new Date()
        ));

        verify(messageService, never()).publishMessage(anyList(), any());
    }
}
