package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class VaultSiteDomainBo {

    @Size(max = 255, message = "域名最长 255 字符")
    private String customDomain;
}
