package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class VaultSharePatchBo {

    /** keep | set | clear */
    private String passwordAction;

    @Size(max = 64, message = "密码最长 64 字符")
    private String password;

    /** 7d | 30d | never */
    private String expiresIn;
}
