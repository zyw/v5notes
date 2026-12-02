package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class VaultPublicUnlockBo {

    @NotBlank(message = "请输入访问密码")
    @Size(max = 64, message = "密码长度超出限制")
    private String password;
}
