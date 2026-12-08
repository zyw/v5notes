package xin.v5ai.vault.domain.vo;

import lombok.Data;

@Data
public class VaultPublishFeaturesVo {

    private boolean shareEnabled;

    private boolean sitePublishEnabled;

    private boolean reviewRequired;

    private boolean publishBanned;

    private String publishBanReason;

    private java.util.Date publishBanUntil;
}
