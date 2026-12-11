package xin.v5ai.vault.controller;

import cn.dev33.satoken.annotation.SaIgnore;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpRange;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.core.utils.ServletUtils;
import xin.v5ai.common.satoken.utils.LoginHelper;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.VaultPublicUnlockBo;
import xin.v5ai.vault.domain.vo.VaultDomainResolveVo;
import xin.v5ai.vault.domain.vo.VaultPublicPageVo;
import xin.v5ai.vault.domain.vo.VaultPublicSearchHitVo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.service.IVaultPublishService;

import java.util.List;
import java.util.concurrent.TimeUnit;

@SaIgnore
@RequiredArgsConstructor
@RestController
@RequestMapping("/public/v1")
public class VaultPublicReadController {

    private final IVaultPublishService publishService;

    @GetMapping("/resolve-domain")
    public R<VaultDomainResolveVo> resolveDomain(@RequestParam("host") String host) {
        return R.ok(publishService.resolveCustomDomain(host));
    }

    @GetMapping("/s/{token}")
    public R<VaultPublicShareVo> getShare(
        @PathVariable String token,
        @RequestHeader(value = "X-Vault-Unlock-Token", required = false) String unlockHeader,
        @RequestParam(value = "unlock", required = false) String unlockParam) {
        return R.ok(publishService.getPublicShare(token, firstNonBlank(unlockHeader, unlockParam), currentUserIdOrNull()));
    }

    @PostMapping("/s/{token}/unlock")
    public R<VaultPublicUnlockVo> unlockShare(
        @PathVariable String token,
        @Valid @RequestBody VaultPublicUnlockBo bo,
        HttpServletRequest request) {
        return R.ok(publishService.unlockPublicShare(token, bo.getPassword(), ServletUtils.getClientIP(request)));
    }

    @GetMapping("/p/{slug}")
    public R<VaultPublicSiteVo> getSite(
        @PathVariable String slug,
        @RequestHeader(value = "X-Vault-Unlock-Token", required = false) String unlockHeader,
        @RequestParam(value = "unlock", required = false) String unlockParam,
        @RequestHeader(value = "X-Vault-Access-Key", required = false) String accessKeyHeader,
        @RequestParam(value = "key", required = false) String accessKeyParam) {
        return R.ok(publishService.getPublicSite(
            slug,
            firstNonBlank(unlockHeader, unlockParam),
            firstNonBlank(accessKeyHeader, accessKeyParam),
            currentUserIdOrNull()
        ));
    }

    @PostMapping("/p/{slug}/unlock")
    public R<VaultPublicUnlockVo> unlockSite(
        @PathVariable String slug,
        @Valid @RequestBody VaultPublicUnlockBo bo,
        @RequestHeader(value = "X-Vault-Access-Key", required = false) String accessKeyHeader,
        @RequestParam(value = "key", required = false) String accessKeyParam,
        HttpServletRequest request) {
        return R.ok(publishService.unlockPublicSite(
            slug,
            bo.getPassword(),
            firstNonBlank(accessKeyHeader, accessKeyParam),
            ServletUtils.getClientIP(request)
        ));
    }

    @GetMapping("/p/{slug}/page")
    public R<VaultPublicPageVo> getSitePage(
        @PathVariable String slug,
        @RequestParam("path") String path,
        @RequestHeader(value = "X-Vault-Unlock-Token", required = false) String unlockHeader,
        @RequestParam(value = "unlock", required = false) String unlockParam,
        @RequestHeader(value = "X-Vault-Access-Key", required = false) String accessKeyHeader,
        @RequestParam(value = "key", required = false) String accessKeyParam) {
        return R.ok(publishService.getPublicSitePage(
            slug,
            path,
            firstNonBlank(unlockHeader, unlockParam),
            firstNonBlank(accessKeyHeader, accessKeyParam),
            currentUserIdOrNull()
        ));
    }

    @GetMapping("/p/{slug}/search")
    public R<List<VaultPublicSearchHitVo>> searchSite(
        @PathVariable String slug,
        @RequestParam("q") String q,
        @RequestParam(value = "limit", required = false, defaultValue = "20") Integer limit,
        @RequestHeader(value = "X-Vault-Unlock-Token", required = false) String unlockHeader,
        @RequestParam(value = "unlock", required = false) String unlockParam,
        @RequestHeader(value = "X-Vault-Access-Key", required = false) String accessKeyHeader,
        @RequestParam(value = "key", required = false) String accessKeyParam,
        HttpServletRequest request) {
        return R.ok(publishService.searchPublicSite(
            slug,
            q,
            limit,
            firstNonBlank(unlockHeader, unlockParam),
            firstNonBlank(accessKeyHeader, accessKeyParam),
            currentUserIdOrNull(),
            ServletUtils.getClientIP(request)
        ));
    }

    @GetMapping("/assets/{ownerType}/{ownerId}/{contentHash}")
    public ResponseEntity<StreamingResponseBody> getAsset(
        @PathVariable String ownerType,
        @PathVariable String ownerId,
        @PathVariable String contentHash,
        @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader,
        @RequestHeader(value = "X-Vault-Unlock-Token", required = false) String unlockHeader,
        @RequestParam(value = "unlock", required = false) String unlockParam,
        @RequestHeader(value = "X-Vault-Access-Key", required = false) String accessKeyHeader,
        @RequestParam(value = "key", required = false) String accessKeyParam) {
        Long id;
        try {
            id = Long.parseLong(ownerId);
        } catch (NumberFormatException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "ownerId 无效");
        }
        VaultPublishAsset asset = publishService.getPublicAssetMeta(
            ownerType,
            id,
            contentHash,
            firstNonBlank(unlockHeader, unlockParam),
            firstNonBlank(accessKeyHeader, accessKeyParam),
            currentUserIdOrNull()
        );
        java.util.Optional<IVaultPublishService.PublicAssetRedirect> redirect =
            publishService.resolvePublicAssetRedirect(asset);
        if (redirect.isPresent()) {
            IVaultPublishService.PublicAssetRedirect target = redirect.get();
            CacheControl redirectCache = target.immutablePublic()
                ? CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable()
                : CacheControl.noStore().cachePrivate();
            return ResponseEntity.status(org.springframework.http.HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, target.location())
                .cacheControl(redirectCache)
                .header("X-Content-Type-Options", "nosniff")
                .build();
        }
        boolean inlineSafe = isInlineSafeMime(asset.getMimeType());
        MediaType mediaType = MediaType.APPLICATION_OCTET_STREAM;
        if (inlineSafe) {
            try {
                mediaType = MediaType.parseMediaType(asset.getMimeType());
            } catch (Exception ex) {
                inlineSafe = false;
                mediaType = MediaType.APPLICATION_OCTET_STREAM;
            }
        }
        long totalLength = asset.getSizeBytes() != null
            ? Math.max(0L, asset.getSizeBytes())
            : (asset.getContent() != null ? asset.getContent().length : 0L);
        CacheControl cacheControl = CacheControl.maxAge(1, TimeUnit.HOURS).cachePrivate();

        if (rangeHeader != null && !rangeHeader.isBlank() && totalLength > 0) {
            try {
                List<HttpRange> ranges = HttpRange.parseRanges(rangeHeader);
                if (!ranges.isEmpty()) {
                    HttpRange range = ranges.get(0);
                    long start = range.getRangeStart(totalLength);
                    long end = range.getRangeEnd(totalLength);
                    // RFC 9110：起点超出资源长度属于不满足的范围，返回 416 而不是整文件 200。
                    if (start >= totalLength) {
                        return ResponseEntity.status(org.springframework.http.HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                            .header("X-Content-Type-Options", "nosniff")
                            .header(HttpHeaders.CONTENT_RANGE, "bytes */" + totalLength)
                            .build();
                    }
                    if (start >= 0 && start <= end && end < totalLength) {
                        long sliceLength = end - start + 1;
                        StreamingResponseBody body = outputStream -> {
                            publishService.streamPublicAsset(asset, start, sliceLength, outputStream);
                            outputStream.flush();
                        };
                        ResponseEntity.BodyBuilder builder = ResponseEntity.status(org.springframework.http.HttpStatus.PARTIAL_CONTENT)
                            .contentType(mediaType)
                            .cacheControl(cacheControl)
                            .header("X-Content-Type-Options", "nosniff")
                            .header(HttpHeaders.ACCEPT_RANGES, "bytes")
                            .header(HttpHeaders.CONTENT_RANGE, "bytes " + start + "-" + end + "/" + totalLength)
                            .contentLength(sliceLength);
                        if (!inlineSafe) {
                            builder.header(HttpHeaders.CONTENT_DISPOSITION, "attachment");
                        }
                        return builder.body(body);
                    }
                }
            } catch (IllegalArgumentException ex) {
                return ResponseEntity.status(org.springframework.http.HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    .header("X-Content-Type-Options", "nosniff")
                    .header(HttpHeaders.CONTENT_RANGE, "bytes */" + totalLength)
                    .build();
            }
        }

        StreamingResponseBody body = outputStream -> {
            publishService.streamPublicAsset(asset, 0L, totalLength, outputStream);
            outputStream.flush();
        };
        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
            .contentType(mediaType)
            .cacheControl(cacheControl)
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.ACCEPT_RANGES, "bytes")
            .contentLength(totalLength);
        if (!inlineSafe) {
            builder.header(HttpHeaders.CONTENT_DISPOSITION, "attachment");
        }
        return builder.body(body);
    }

    @PostMapping("/reports")
    public R<Void> submitReport(@Valid @RequestBody xin.v5ai.vault.domain.bo.VaultPublicReportBo bo,
                                HttpServletRequest request) {
        publishService.submitPublicReport(bo, ServletUtils.getClientIP(request));
        return R.ok();
    }

    private static boolean isInlineSafeMime(String rawMime) {
        if (rawMime == null || rawMime.isBlank()) {
            return false;
        }
        String mime = rawMime.trim().toLowerCase(java.util.Locale.ROOT);
        int semi = mime.indexOf(';');
        if (semi >= 0) {
            mime = mime.substring(0, semi).trim();
        }
        if (mime.contains("html") || mime.contains("svg") || mime.contains("xml")
            || mime.contains("javascript") || mime.contains("ecmascript")) {
            return false;
        }
        return "image/png".equals(mime)
            || "image/jpeg".equals(mime)
            || "image/webp".equals(mime)
            || "image/gif".equals(mime)
            || "image/avif".equals(mime)
            || "application/pdf".equals(mime)
            || "video/mp4".equals(mime)
            || "video/webm".equals(mime)
            || mime.startsWith("audio/");
    }

    private static Long currentUserIdOrNull() {
        try {
            return LoginHelper.isLogin() ? LoginHelper.getUserId() : null;
        } catch (Exception ex) {
            return null;
        }
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) return a;
        if (b != null && !b.isBlank()) return b;
        return null;
    }
}
