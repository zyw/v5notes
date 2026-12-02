package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import xin.v5ai.vault.domain.VaultPublishAsset;

public interface VaultPublishAssetMapper extends BaseMapper<VaultPublishAsset> {

    @Select("SELECT content FROM vault_publish_asset WHERE id = #{assetId}")
    byte[] selectContentById(@Param("assetId") Long assetId);
}
