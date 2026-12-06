package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Result;
import org.apache.ibatis.annotations.Results;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.type.ByteArrayTypeHandler;
import org.apache.ibatis.type.JdbcType;
import xin.v5ai.vault.domain.VaultPublishAsset;

public interface VaultPublishAssetMapper extends BaseMapper<VaultPublishAsset> {

    /**
     * Load BLOB content through an entity projection instead of returning {@code byte[]} directly:
     * MyBatis treats array return types as multi-row queries of the component type ({@code Byte}),
     * causing JDBC to coerce the entire BLOB into a single {@link java.lang.Byte}.
     */
    @Select("SELECT id, content FROM vault_publish_asset WHERE id = #{assetId}")
    @Results({
        @Result(column = "id", property = "id", id = true),
        @Result(column = "content", property = "content", jdbcType = JdbcType.LONGVARBINARY, typeHandler = ByteArrayTypeHandler.class)
    })
    VaultPublishAsset selectContentEntityById(@Param("assetId") Long assetId);

    default byte[] selectContentById(Long assetId) {
        VaultPublishAsset row = selectContentEntityById(assetId);
        return row == null ? null : row.getContent();
    }
}
