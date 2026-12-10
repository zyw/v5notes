package xin.v5ai.vault.controller;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.mapper.*;
import xin.v5ai.vault.service.IVaultPublishService;
import xin.v5ai.vault.service.impl.VaultPublishServiceImpl;

import javax.sql.DataSource;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class VaultPublicReadControllerTest {

    @Test
    void getAssetStreamsFullAndPartialRangeWithoutCopyingWholeArray() throws Exception {
        byte[] payload = "0123456789abcdefghij".getBytes(StandardCharsets.UTF_8);
        VaultPublishAsset meta = new VaultPublishAsset();
        meta.setId(42L);
        meta.setMimeType("image/png");
        meta.setSizeBytes((long) payload.length);

        IVaultPublishService service = mock(IVaultPublishService.class);
        when(service.getPublicAssetMeta(eq("site"), eq(10L), eq("sha256:abc"), any(), any(), any()))
            .thenReturn(meta);
        doAnswer(inv -> {
            long offset = inv.getArgument(1);
            long length = inv.getArgument(2);
            java.io.OutputStream out = inv.getArgument(3);
            out.write(payload, (int) offset, (int) length);
            return null;
        }).when(service).streamPublicAsset(eq(meta), anyLong(), anyLong(), any());

        VaultPublicReadController controller = new VaultPublicReadController(service);

        // Full stream
        ResponseEntity<StreamingResponseBody> fullResp =
            controller.getAsset("site", "10", "sha256:abc", null, null, null, null, null);
        assertEquals(HttpStatus.OK, fullResp.getStatusCode());
        assertEquals(payload.length, fullResp.getHeaders().getContentLength());
        assertEquals("bytes", fullResp.getHeaders().getFirst(HttpHeaders.ACCEPT_RANGES));
        assertNotNull(fullResp.getBody());
        ByteArrayOutputStream fullOut = new ByteArrayOutputStream();
        fullResp.getBody().writeTo(fullOut);
        assertArrayEquals(payload, fullOut.toByteArray());

        // Partial Range stream
        ResponseEntity<StreamingResponseBody> rangeResp =
            controller.getAsset("site", "10", "sha256:abc", "bytes=4-9", null, null, null, null);
        assertEquals(HttpStatus.PARTIAL_CONTENT, rangeResp.getStatusCode());
        assertEquals("bytes 4-9/20", rangeResp.getHeaders().getFirst(HttpHeaders.CONTENT_RANGE));
        assertEquals(6L, rangeResp.getHeaders().getContentLength());
        assertNotNull(rangeResp.getBody());
        ByteArrayOutputStream rangeOut = new ByteArrayOutputStream();
        rangeResp.getBody().writeTo(rangeOut);
        assertEquals("456789", rangeOut.toString(StandardCharsets.UTF_8));

        // Invalid Range -> 416
        ResponseEntity<StreamingResponseBody> invalidResp =
            controller.getAsset("site", "10", "sha256:abc", "bytes=100-200", null, null, null, null);
        assertEquals(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE, invalidResp.getStatusCode());
        assertEquals("bytes */20", invalidResp.getHeaders().getFirst(HttpHeaders.CONTENT_RANGE));
    }

    @Test
    void streamPublicAssetReadsSliceDirectlyFromJdbcBinaryStream() throws Exception {
        byte[] payload = "abcdefghijklmnopqrstuvwxyz".getBytes(StandardCharsets.UTF_8);
        DataSource dataSource = mock(DataSource.class);
        Connection conn = mock(Connection.class);
        PreparedStatement ps = mock(PreparedStatement.class);
        ResultSet rs = mock(ResultSet.class);
        when(dataSource.getConnection()).thenReturn(conn);
        when(conn.prepareStatement("SELECT content FROM vault_publish_asset WHERE id = ?")).thenReturn(ps);
        when(ps.executeQuery()).thenReturn(rs);
        when(rs.next()).thenReturn(true);
        when(rs.getBinaryStream(1)).thenReturn(new ByteArrayInputStream(payload));

        VaultPublishServiceImpl service = new VaultPublishServiceImpl(
            mock(VaultShareNoteMapper.class),
            mock(VaultPublishSiteMapper.class),
            mock(VaultPublishPageMapper.class),
            mock(VaultPublishAssetMapper.class),
            mock(VaultPublishReleaseMapper.class),
            mock(VaultPublishDailyStatMapper.class),
            mock(VaultAdminMapper.class),
            null,
            null,
            null,
            "test-secret",
            null,
            null,
            null,
            null,
            null,
            dataSource
        );

        VaultPublishAsset asset = new VaultPublishAsset();
        asset.setId(77L);
        asset.setSizeBytes((long) payload.length);

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        service.streamPublicAsset(asset, 5L, 6L, out);
        assertEquals("fghijk", out.toString(StandardCharsets.UTF_8));
    }
}
