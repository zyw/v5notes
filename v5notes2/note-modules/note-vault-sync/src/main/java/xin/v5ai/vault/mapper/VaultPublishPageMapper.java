package xin.v5ai.vault.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import xin.v5ai.vault.domain.VaultPublishPage;

import java.util.List;

public interface VaultPublishPageMapper extends BaseMapper<VaultPublishPage> {

    @Select("SELECT content FROM vault_publish_page WHERE id = #{pageId}")
    String selectContentById(@Param("pageId") Long pageId);

    @Select("SELECT id, site_id, rel_path, permalink, title, content, sort_order, published_at " +
            "FROM vault_publish_page " +
            "WHERE site_id = #{siteId} " +
            "ORDER BY sort_order ASC, rel_path ASC")
    List<VaultPublishPage> selectPagesWithContentBySiteId(@Param("siteId") Long siteId);

    @Select("SELECT id, site_id, rel_path, permalink, title, content, sort_order, published_at " +
            "FROM vault_publish_page " +
            "WHERE site_id = #{siteId} " +
            "AND (LOWER(title) LIKE #{likePattern} ESCAPE '\\\\' " +
            "OR LOWER(rel_path) LIKE #{likePattern} ESCAPE '\\\\' " +
            "OR LOWER(content) LIKE #{likePattern} ESCAPE '\\\\') " +
            "ORDER BY sort_order ASC, rel_path ASC " +
            "LIMIT 200")
    List<VaultPublishPage> searchPagesBySiteId(@Param("siteId") Long siteId, @Param("likePattern") String likePattern);
}
