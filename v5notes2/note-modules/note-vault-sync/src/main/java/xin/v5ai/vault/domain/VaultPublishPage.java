package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

@Data
@TableName("vault_publish_page")
public class VaultPublishPage implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    private Long siteId;

    private String relPath;

    private String permalink;

    private String title;

    private String contentHash;

    @TableField(select = false)
    private String content;

    private Long sizeBytes;

    private Integer sortOrder;

    private Date publishedAt;

    private Date updateTime;
}
