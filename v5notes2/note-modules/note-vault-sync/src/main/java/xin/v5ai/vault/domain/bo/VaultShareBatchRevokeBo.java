package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class VaultShareBatchRevokeBo {

    @NotEmpty(message = "请选择要撤销的分享记录")
    @Size(max = 100, message = "单次最多撤销 100 条分享")
    private List<String> shareIds;
}
