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
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class VaultPublishReviewNotifierTest {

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
}
