package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;
import java.util.List;

@Data
public class VaultPublicShareVo {

    private Boolean locked;

    private String title;

    private String content;

    private Date updatedAt;

    private Date expiresAt;

    private List<VaultPublicAssetVo> assets;

    private String disclaimerZh;

    private String disclaimerEn;
}
