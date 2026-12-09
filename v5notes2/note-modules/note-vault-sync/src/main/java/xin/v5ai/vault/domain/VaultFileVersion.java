package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

@Data
@TableName("vault_file_version")
public class VaultFileVersion implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id")
    private Long id;

    private Long vaultId;

    private Long fileId;

    private Long rev;

    private String fileType;

    private String contentHash;

    private Long sizeBytes;

    /**
     * UTF-8 historical body snapshot for {@code note} / {@code config}.
     * Excluded from default selects so version-list queries stay lightweight.
     */
    @TableField(select = false)
    private String content;

    private Date capturedAt;
}
