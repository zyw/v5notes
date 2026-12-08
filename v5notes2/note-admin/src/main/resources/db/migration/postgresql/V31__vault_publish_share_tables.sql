-- Vault 官方发布与单篇分享快照表（PostgreSQL 方言，与 vault_file 同步表完全隔离）

CREATE TABLE IF NOT EXISTS vault_share_note
(
    id              bigint        NOT NULL,
    user_id         bigint        NOT NULL,
    vault_id        bigint                 DEFAULT NULL,
    local_vault_key varchar(128)  NOT NULL,
    source_path     varchar(1024) NOT NULL,
    title           varchar(255)  NOT NULL,
    share_token     varchar(32)   NOT NULL,
    content_hash    varchar(80)   NOT NULL,
    content         text          NOT NULL,
    size_bytes      bigint        NOT NULL DEFAULT 0,
    password_hash   varchar(100)           DEFAULT NULL,
    expires_at      timestamp              DEFAULT NULL,
    status          char(1)       NOT NULL DEFAULT '1',
    view_count      bigint        NOT NULL DEFAULT 0,
    last_synced_at  timestamp     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    create_time     timestamp              DEFAULT CURRENT_TIMESTAMP,
    update_time     timestamp              DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_share_token ON vault_share_note (share_token);
CREATE INDEX IF NOT EXISTS idx_vault_share_user_vault ON vault_share_note (user_id, local_vault_key);
CREATE INDEX IF NOT EXISTS idx_vault_share_source ON vault_share_note (user_id, local_vault_key, source_path);

COMMENT ON TABLE vault_share_note IS 'Vault 单篇分享记录';
COMMENT ON COLUMN vault_share_note.id IS '分享记录 ID（雪花）';
COMMENT ON COLUMN vault_share_note.user_id IS '所属用户 ID';
COMMENT ON COLUMN vault_share_note.vault_id IS '关联云端库 ID（纯本地库可为空）';
COMMENT ON COLUMN vault_share_note.local_vault_key IS '客户端库稳定标识（localVaultKey）';
COMMENT ON COLUMN vault_share_note.source_path IS '源笔记在库内相对路径';
COMMENT ON COLUMN vault_share_note.title IS '展示标题';
COMMENT ON COLUMN vault_share_note.share_token IS '高熵随机公开访问 Token';
COMMENT ON COLUMN vault_share_note.content_hash IS '正文快照 SHA-256（sha256:hex）';
COMMENT ON COLUMN vault_share_note.content IS '单篇分享 Markdown/文本快照';
COMMENT ON COLUMN vault_share_note.size_bytes IS '正文快照字节数';
COMMENT ON COLUMN vault_share_note.password_hash IS '可选访问密码（BCrypt）';
COMMENT ON COLUMN vault_share_note.expires_at IS '过期时间（NULL 表示永久）';
COMMENT ON COLUMN vault_share_note.status IS '状态（1有效 0已撤销）';
COMMENT ON COLUMN vault_share_note.view_count IS '累计阅读次数';
COMMENT ON COLUMN vault_share_note.last_synced_at IS '最近更新快照时间';

CREATE TABLE IF NOT EXISTS vault_publish_site
(
    id              bigint        NOT NULL,
    user_id         bigint        NOT NULL,
    vault_id        bigint                 DEFAULT NULL,
    local_vault_key varchar(128)  NOT NULL,
    slug            varchar(64)   NOT NULL,
    title           varchar(100)  NOT NULL,
    description     varchar(300)           DEFAULT NULL,
    visibility      varchar(16)   NOT NULL DEFAULT 'private',
    password_hash   varchar(100)           DEFAULT NULL,
    home_path       varchar(1024)          DEFAULT NULL,
    published_count integer       NOT NULL DEFAULT 0,
    total_bytes     bigint        NOT NULL DEFAULT 0,
    last_publish_at timestamp              DEFAULT NULL,
    del_flag        char(1)       NOT NULL DEFAULT '0',
    create_time     timestamp              DEFAULT CURRENT_TIMESTAMP,
    update_time     timestamp              DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_site_slug ON vault_publish_site (slug);
CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_site_user_vault ON vault_publish_site (user_id, local_vault_key);

COMMENT ON TABLE vault_publish_site IS 'Vault 官方发布站点';
COMMENT ON COLUMN vault_publish_site.id IS '站点 ID（雪花）';
COMMENT ON COLUMN vault_publish_site.user_id IS '所属用户 ID';
COMMENT ON COLUMN vault_publish_site.vault_id IS '关联云端库 ID（可为空）';
COMMENT ON COLUMN vault_publish_site.local_vault_key IS '客户端库稳定标识';
COMMENT ON COLUMN vault_publish_site.slug IS '站点访问短路径（/p/{slug}）';
COMMENT ON COLUMN vault_publish_site.title IS '站点标题';
COMMENT ON COLUMN vault_publish_site.description IS '站点简介';
COMMENT ON COLUMN vault_publish_site.visibility IS '可见性（private/unlisted/public）';
COMMENT ON COLUMN vault_publish_site.password_hash IS '可选全站访问密码（BCrypt）';
COMMENT ON COLUMN vault_publish_site.home_path IS '站点首页相对路径';
COMMENT ON COLUMN vault_publish_site.published_count IS '已上线页面数';
COMMENT ON COLUMN vault_publish_site.total_bytes IS '站点快照与附件总字节数';
COMMENT ON COLUMN vault_publish_site.last_publish_at IS '最近发布时间';
COMMENT ON COLUMN vault_publish_site.del_flag IS '删除标志（0存在 2删除）';

CREATE TABLE IF NOT EXISTS vault_publish_page
(
    id           bigint        NOT NULL,
    site_id      bigint        NOT NULL,
    rel_path     varchar(1024) NOT NULL,
    permalink    varchar(512)           DEFAULT NULL,
    title        varchar(255)  NOT NULL,
    content_hash varchar(80)   NOT NULL,
    content      text          NOT NULL,
    size_bytes   bigint        NOT NULL DEFAULT 0,
    sort_order   integer       NOT NULL DEFAULT 0,
    published_at timestamp     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    update_time  timestamp              DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_vault_pub_page_site ON vault_publish_page (site_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_pub_page_path ON vault_publish_page (site_id, rel_path);
CREATE INDEX IF NOT EXISTS idx_vault_pub_page_permalink ON vault_publish_page (site_id, permalink);

COMMENT ON TABLE vault_publish_page IS 'Vault 站点已发布页面';
COMMENT ON COLUMN vault_publish_page.id IS '页面快照 ID（雪花）';
COMMENT ON COLUMN vault_publish_page.site_id IS '所属站点 ID';
COMMENT ON COLUMN vault_publish_page.rel_path IS '库内相对路径（用于重建目录树）';
COMMENT ON COLUMN vault_publish_page.permalink IS '可选自定义 URL 路径';
COMMENT ON COLUMN vault_publish_page.title IS '页面标题';
COMMENT ON COLUMN vault_publish_page.content_hash IS '正文快照 SHA-256';
COMMENT ON COLUMN vault_publish_page.content IS '页面 Markdown/文本快照';
COMMENT ON COLUMN vault_publish_page.size_bytes IS '正文字节数';
COMMENT ON COLUMN vault_publish_page.sort_order IS '同级排序';
COMMENT ON COLUMN vault_publish_page.published_at IS '最近发布时间';

CREATE TABLE IF NOT EXISTS vault_publish_asset
(
    id           bigint        NOT NULL,
    owner_type   varchar(16)   NOT NULL,
    owner_id     bigint        NOT NULL,
    rel_path     varchar(1024) NOT NULL,
    content_hash varchar(80)   NOT NULL,
    mime_type    varchar(128)  NOT NULL DEFAULT 'application/octet-stream',
    size_bytes   bigint        NOT NULL DEFAULT 0,
    content      bytea         NOT NULL,
    create_time  timestamp              DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_pub_asset ON vault_publish_asset (owner_type, owner_id, rel_path);
CREATE INDEX IF NOT EXISTS idx_vault_pub_asset_hash ON vault_publish_asset (owner_type, owner_id, content_hash);

COMMENT ON TABLE vault_publish_asset IS 'Vault 发布关联附件';
COMMENT ON COLUMN vault_publish_asset.id IS '附件映射 ID（雪花）';
COMMENT ON COLUMN vault_publish_asset.owner_type IS '归属类型（share / site）';
COMMENT ON COLUMN vault_publish_asset.owner_id IS 'share_id 或 site_id';
COMMENT ON COLUMN vault_publish_asset.rel_path IS 'Markdown 中引用的相对路径';
COMMENT ON COLUMN vault_publish_asset.content_hash IS '附件 SHA-256（sha256:hex）';
COMMENT ON COLUMN vault_publish_asset.content IS '附件二进制内容';
