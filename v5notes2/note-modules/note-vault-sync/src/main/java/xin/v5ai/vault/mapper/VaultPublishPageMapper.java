package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import xin.v5ai.vault.domain.VaultPublishPage;

public interface VaultPublishPageMapper extends BaseMapper<VaultPublishPage> {

    @Select("SELECT content FROM vault_publish_page WHERE id = #{pageId}")
    String selectContentById(@Param("pageId") Long pageId);
}
