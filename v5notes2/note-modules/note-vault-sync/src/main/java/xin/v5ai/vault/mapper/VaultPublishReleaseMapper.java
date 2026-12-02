package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import xin.v5ai.vault.domain.VaultPublishRelease;

public interface VaultPublishReleaseMapper extends BaseMapper<VaultPublishRelease> {

    @Select("SELECT snapshot_json FROM vault_publish_release WHERE id = #{releaseId}")
    String selectSnapshotJsonById(@Param("releaseId") Long releaseId);
}
