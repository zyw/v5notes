package xin.v5ai.vault.domain.bo;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class VaultSitePublishBatchBo {

    @Valid
    private List<PageItem> upsertPages;

    private List<String> deletePaths;

    @Valid
    private List<VaultPublishAssetUploadBo> assets;

    @Data
    public static class PageItem {

        @NotBlank(message = "relPath 不能为空")
        @Size(max = 1024, message = "relPath 最长 1024 字符")
        private String relPath;

        @Size(max = 512, message = "permalink 最长 512 字符")
        private String permalink;

        @NotBlank(message = "title 不能为空")
        @Size(max = 255, message = "title 最长 255 字符")
        private String title;

        @NotNull(message = "content 不能为空")
        private String content;

        private Integer sortOrder;
    }
}
