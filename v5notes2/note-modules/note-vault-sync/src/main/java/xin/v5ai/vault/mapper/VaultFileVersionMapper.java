package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import xin.v5ai.vault.domain.VaultFileVersion;

public interface VaultFileVersionMapper extends BaseMapper<VaultFileVersion> {

    @Select("SELECT content FROM vault_file_version WHERE id = #{id}")
    String selectContentById(@Param("id") Long id);
}
