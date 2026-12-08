package xin.v5ai.vault.controller.admin;

import cn.dev33.satoken.annotation.SaCheckPermission;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.common.core.domain.PageResult;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.log.annotation.Log;
import xin.v5ai.common.log.enums.BusinessType;
import xin.v5ai.common.mybatis.core.page.PageQuery;
import xin.v5ai.common.redis.annotation.RepeatSubmit;
import xin.v5ai.common.web.core.BaseController;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.admin.VaultAdminPublishConfigBo;
import xin.v5ai.vault.domain.bo.admin.VaultAdminSiteVisibilityBo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminPublishAssetVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminPublishConfigVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminShareContentVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminShareVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSitePageContentVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSitePageVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSiteReleaseVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSiteVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.service.IVaultAdminPublishService;

import java.io.OutputStream;
import java.util.List;
import java.util.Locale;

/**
 * 管理端 Vault 发布与分享治理接口。
 */
@Validated
@RequiredArgsConstructor
@RestController
@RequestMapping("/vault/admin/publish")
public class VaultAdminPublishController extends BaseController {

    private final IVaultAdminPublishService adminPublishService;

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/config")
    public R<VaultAdminPublishConfigVo> config() {
        return R.ok(adminPublishService.getConfig());
    }

    @SaCheckPermission("vault:publish:config")
    @Log(title = "Vault发布开关配置", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PutMapping("/config")
    public R<VaultAdminPublishConfigVo> updateConfig(@Valid @RequestBody VaultAdminPublishConfigBo bo) {
        return R.ok(adminPublishService.updateConfig(bo));
    }

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/shares")
    public R<PageResult<VaultAdminShareVo>> shares(@RequestParam(required = false) String keyword,
                                                   @RequestParam(required = false) String status,
                                                   @RequestParam(required = false) Boolean hasPassword,
                                                   PageQuery pageQuery) {
        return R.ok(adminPublishService.listShares(keyword, status, hasPassword, pageQuery));
    }

    @SaCheckPermission("vault:publish:content")
    @Log(title = "Vault分享快照预览", businessType = BusinessType.OTHER, isSaveResponseData = false)
    @GetMapping("/shares/{shareId}/content")
    public R<VaultAdminShareContentVo> shareContent(@PathVariable String shareId) {
        return R.ok(adminPublishService.getShareContent(parseId(shareId, "shareId")));
    }

    @SaCheckPermission("vault:publish:remove")
    @Log(title = "Vault强制撤销分享", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PostMapping("/shares/{shareId}/revoke")
    public R<Void> revokeShare(@PathVariable String shareId) {
        adminPublishService.revokeShare(parseId(shareId, "shareId"));
        return R.ok();
    }

    @SaCheckPermission("vault:publish:remove")
    @Log(title = "Vault删除分享记录", businessType = BusinessType.DELETE)
    @RepeatSubmit()
    @DeleteMapping("/shares/{shareId}")
    public R<Void> deleteShare(@PathVariable String shareId) {
        adminPublishService.deleteShare(parseId(shareId, "shareId"));
        return R.ok();
    }

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/sites")
    public R<PageResult<VaultAdminSiteVo>> sites(@RequestParam(required = false) String keyword,
                                                 @RequestParam(required = false) String visibility,
                                                 PageQuery pageQuery) {
        return R.ok(adminPublishService.listSites(keyword, visibility, pageQuery));
    }

    @SaCheckPermission("vault:publish:query")
    @GetMapping("/sites/{siteId}")
    public R<VaultAdminSiteVo> siteDetail(@PathVariable String siteId) {
        return R.ok(adminPublishService.getSite(parseId(siteId, "siteId")));
    }

    @SaCheckPermission("vault:publish:manage")
    @Log(title = "Vault调整站点可见性", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PutMapping("/sites/{siteId}/visibility")
    public R<VaultAdminSiteVo> updateSiteVisibility(@PathVariable String siteId,
                                                    @Valid @RequestBody VaultAdminSiteVisibilityBo bo) {
        return R.ok(adminPublishService.updateSiteVisibility(parseId(siteId, "siteId"), bo.getVisibility()));
    }

    @SaCheckPermission("vault:publish:manage")
    @Log(title = "Vault解绑站点自定义域名", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @DeleteMapping("/sites/{siteId}/domain")
    public R<VaultAdminSiteVo> clearSiteDomain(@PathVariable String siteId) {
        return R.ok(adminPublishService.clearSiteDomain(parseId(siteId, "siteId")));
    }

    @SaCheckPermission("vault:publish:remove")
    @Log(title = "Vault删除发布站点", businessType = BusinessType.DELETE)
    @RepeatSubmit()
    @DeleteMapping("/sites/{siteId}")
    public R<Void> deleteSite(@PathVariable String siteId) {
        adminPublishService.deleteSite(parseId(siteId, "siteId"));
        return R.ok();
    }

    @SaCheckPermission("vault:publish:query")
    @GetMapping("/sites/{siteId}/pages")
    public R<PageResult<VaultAdminSitePageVo>> sitePages(@PathVariable String siteId,
                                                         @RequestParam(required = false) String keyword,
                                                         PageQuery pageQuery) {
        return R.ok(adminPublishService.listSitePages(parseId(siteId, "siteId"), keyword, pageQuery));
    }

    @SaCheckPermission("vault:publish:content")
    @Log(title = "Vault站点页面快照预览", businessType = BusinessType.OTHER, isSaveResponseData = false)
    @GetMapping("/sites/{siteId}/pages/{pageId}/content")
    public R<VaultAdminSitePageContentVo> sitePageContent(@PathVariable String siteId,
                                                          @PathVariable String pageId) {
        return R.ok(adminPublishService.getSitePageContent(parseId(siteId, "siteId"), parseId(pageId, "pageId")));
    }

    @SaCheckPermission("vault:publish:remove")
    @Log(title = "Vault下线站点页面", businessType = BusinessType.DELETE)
    @RepeatSubmit()
    @DeleteMapping("/sites/{siteId}/pages/{pageId}")
    public R<Void> removeSitePage(@PathVariable String siteId, @PathVariable String pageId) {
        adminPublishService.removeSitePage(parseId(siteId, "siteId"), parseId(pageId, "pageId"));
        return R.ok();
    }

    @SaCheckPermission("vault:publish:query")
    @GetMapping("/sites/{siteId}/assets")
    public R<PageResult<VaultAdminPublishAssetVo>> siteAssets(@PathVariable String siteId,
                                                              @RequestParam(required = false) String keyword,
                                                              PageQuery pageQuery) {
        return R.ok(adminPublishService.listSiteAssets(parseId(siteId, "siteId"), keyword, pageQuery));
    }

    @SaCheckPermission("vault:publish:query")
    @GetMapping("/sites/{siteId}/releases")
    public R<List<VaultAdminSiteReleaseVo>> siteReleases(@PathVariable String siteId) {
        return R.ok(adminPublishService.listSiteReleases(parseId(siteId, "siteId")));
    }

    @SaCheckPermission("vault:publish:query")
    @GetMapping("/sites/{siteId}/stats")
    public R<VaultPublishStatsVo> siteStats(@PathVariable String siteId,
                                            @RequestParam(defaultValue = "14") int days) {
        return R.ok(adminPublishService.getSiteStats(parseId(siteId, "siteId"), days));
    }

    @SaCheckPermission("vault:publish:content")
    @Log(title = "Vault发布附件下载", businessType = BusinessType.OTHER, isSaveResponseData = false)
    @GetMapping("/assets/{assetId}/content")
    public void assetContent(@PathVariable String assetId, HttpServletResponse response) throws Exception {
        VaultPublishAsset asset = adminPublishService.requirePublishAssetForAdminRead(parseId(assetId, "assetId"));
        byte[] bytes = asset.getContent();
        response.setHeader("X-Content-Hash", asset.getContentHash());
        response.setHeader("X-Content-Type-Options", "nosniff");
        if (asset.getMimeType() != null && !asset.getMimeType().isBlank()) {
            response.setContentType(asset.getMimeType());
            String lowerMime = asset.getMimeType().toLowerCase(Locale.ROOT);
            if (lowerMime.contains("html") || lowerMime.contains("svg") || lowerMime.contains("javascript")) {
                response.setHeader(HttpHeaders.CONTENT_DISPOSITION, "attachment");
            }
        }
        response.setContentLengthLong(bytes.length);
        try (OutputStream out = response.getOutputStream()) {
            out.write(bytes);
            out.flush();
        }
    }

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/reviews")
    public R<PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReviewItemVo>> reviews(
        @RequestParam(required = false) String ownerType,
        @RequestParam(required = false) String reviewStatus,
        @RequestParam(required = false) String keyword,
        PageQuery pageQuery) {
        return R.ok(adminPublishService.listReviews(ownerType, reviewStatus, keyword, pageQuery));
    }

    @SaCheckPermission("vault:publish:review")
    @Log(title = "Vault发布审批通过", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PostMapping("/reviews/{ownerType}/{ownerId}/approve")
    public R<Void> approveReview(@PathVariable String ownerType, @PathVariable String ownerId) {
        adminPublishService.approveReview(ownerType, parseId(ownerId, "ownerId"),
            xin.v5ai.common.satoken.utils.LoginHelper.getUserId());
        return R.ok();
    }

    @SaCheckPermission("vault:publish:review")
    @Log(title = "Vault发布审批驳回", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PostMapping("/reviews/{ownerType}/{ownerId}/reject")
    public R<Void> rejectReview(@PathVariable String ownerType,
                                @PathVariable String ownerId,
                                @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminReviewRejectBo bo) {
        adminPublishService.rejectReview(ownerType, parseId(ownerId, "ownerId"), bo.getReason(),
            xin.v5ai.common.satoken.utils.LoginHelper.getUserId());
        return R.ok();
    }

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/reports")
    public R<PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReportVo>> reports(
        @RequestParam(required = false) String status,
        @RequestParam(required = false) String ownerType,
        @RequestParam(required = false) String reasonType,
        @RequestParam(required = false) String keyword,
        PageQuery pageQuery) {
        return R.ok(adminPublishService.listReports(status, ownerType, reasonType, keyword, pageQuery));
    }

    @SaCheckPermission("vault:publish:report")
    @Log(title = "Vault内容举报处置", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PostMapping("/reports/{reportId}/handle")
    public R<Void> handleReport(@PathVariable String reportId,
                                @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminReportHandleBo bo) {
        adminPublishService.handleReport(parseId(reportId, "reportId"), bo,
            xin.v5ai.common.satoken.utils.LoginHelper.getUserId());
        return R.ok();
    }

    @SaCheckPermission("vault:publish:manage")
    @Log(title = "Vault用户发布封禁管理", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PutMapping("/users/{userId}/ban")
    public R<Void> updateUserBan(@PathVariable String userId,
                                 @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminUserBanBo bo) {
        adminPublishService.updateUserPublishBan(parseId(userId, "userId"), bo,
            xin.v5ai.common.satoken.utils.LoginHelper.getUserId());
        return R.ok();
    }

    @SaCheckPermission("vault:publish:list")
    @GetMapping("/sensitive-words")
    public R<PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo>> sensitiveWords(
        @RequestParam(required = false) String keyword,
        @RequestParam(required = false) String action,
        @RequestParam(required = false) String category,
        @RequestParam(required = false) Boolean enabled,
        PageQuery pageQuery) {
        return R.ok(adminPublishService.listSensitiveWords(keyword, action, category, enabled, pageQuery));
    }

    @SaCheckPermission("vault:publish:config")
    @Log(title = "Vault敏感词新增", businessType = BusinessType.INSERT)
    @RepeatSubmit()
    @PostMapping("/sensitive-words")
    public R<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo> createSensitiveWord(
        @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo) {
        return R.ok(adminPublishService.createSensitiveWord(bo));
    }

    @SaCheckPermission("vault:publish:config")
    @Log(title = "Vault敏感词批量导入", businessType = BusinessType.IMPORT)
    @RepeatSubmit()
    @PostMapping("/sensitive-words/batch")
    public R<java.util.Map<String, Object>> batchImportSensitiveWords(
        @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBatchBo bo) {
        return R.ok(adminPublishService.batchImportSensitiveWords(bo));
    }

    @SaCheckPermission("vault:publish:config")
    @Log(title = "Vault敏感词编辑", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PutMapping("/sensitive-words/{wordId}")
    public R<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo> updateSensitiveWord(
        @PathVariable String wordId,
        @Valid @RequestBody xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo) {
        return R.ok(adminPublishService.updateSensitiveWord(parseId(wordId, "wordId"), bo));
    }

    @SaCheckPermission("vault:publish:config")
    @Log(title = "Vault敏感词删除", businessType = BusinessType.DELETE)
    @RepeatSubmit()
    @DeleteMapping("/sensitive-words/{wordId}")
    public R<Void> deleteSensitiveWord(@PathVariable String wordId) {
        adminPublishService.deleteSensitiveWord(parseId(wordId, "wordId"));
        return R.ok();
    }

    private static Long parseId(String raw, String label) {
        try {
            return Long.parseLong(raw.trim());
        } catch (Exception ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, label + " 无效");
        }
    }
}
