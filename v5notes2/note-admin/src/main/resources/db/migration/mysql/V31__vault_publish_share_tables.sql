-- Vault 官方发布与单篇分享快照表（与 vault_file 同步表完全隔离）

CREATE TABLE IF NOT EXISTS vault_share_note
(
    id              bigint(20)    NOT NULL COMMENT '分享记录 ID（雪花）',
    user_id         bigint(20)    NOT NULL COMMENT '所属用户 ID',
    vault_id        bigint(20)             DEFAULT NULL COMMENT '关联云端库 ID（纯本地库可为空）',
    local_vault_key varchar(128)  NOT NULL COMMENT '客户端库稳定标识（localVaultKey）',
    source_path     varchar(1024) NOT NULL COMMENT '源笔记在库内相对路径',
    title           varchar(255)  NOT NULL COMMENT '展示标题',
    share_token     varchar(32)   NOT NULL COMMENT '高熵随机公开访问 Token',
    content_hash    varchar(80)   NOT NULL COMMENT '正文快照 SHA-256（sha256:hex）',
    content         longtext      NOT NULL COMMENT '单篇分享 Markdown/文本快照',
    size_bytes      bigint(20)    NOT NULL DEFAULT 0 COMMENT '正文快照字节数',
    password_hash   varchar(100)           DEFAULT NULL COMMENT '可选访问密码（BCrypt）',
    expires_at      datetime               DEFAULT NULL COMMENT '过期时间（NULL 表示永久）',
    status          char(1)       NOT NULL DEFAULT '1' COMMENT '状态（1有效 0已撤销）',
    view_count      bigint(20)    NOT NULL DEFAULT 0 COMMENT '累计阅读次数',
    last_synced_at  datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近更新快照时间',
    create_time     datetime               DEFAULT CURRENT_TIMESTAMP,
    update_time     datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_share_token (share_token),
    KEY idx_vault_share_user_vault (user_id, local_vault_key),
    KEY idx_vault_share_source (user_id, local_vault_key, source_path(255))
) ENGINE = InnoDB COMMENT = 'Vault 单篇分享记录';

CREATE TABLE IF NOT EXISTS vault_publish_site
(
    id              bigint(20)    NOT NULL COMMENT '站点 ID（雪花）',
    user_id         bigint(20)    NOT NULL COMMENT '所属用户 ID',
    vault_id        bigint(20)             DEFAULT NULL COMMENT '关联云端库 ID（可为空）',
    local_vault_key varchar(128)  NOT NULL COMMENT '客户端库稳定标识',
    slug            varchar(64)   NOT NULL COMMENT '站点访问短路径（/p/{slug}）',
    title           varchar(100)  NOT NULL COMMENT '站点标题',
    description     varchar(300)           DEFAULT NULL COMMENT '站点简介',
    visibility      varchar(16)   NOT NULL DEFAULT 'private' COMMENT '可见性（private/unlisted/public）',
    password_hash   varchar(100)           DEFAULT NULL COMMENT '可选全站访问密码（BCrypt）',
    home_path       varchar(1024)          DEFAULT NULL COMMENT '站点首页相对路径',
    published_count int(11)       NOT NULL DEFAULT 0 COMMENT '已上线页面数',
    total_bytes     bigint(20)    NOT NULL DEFAULT 0 COMMENT '站点快照与附件总字节数',
    last_publish_at datetime               DEFAULT NULL COMMENT '最近发布时间',
    del_flag        char(1)       NOT NULL DEFAULT '0' COMMENT '删除标志（0存在 2删除）',
    create_time     datetime               DEFAULT CURRENT_TIMESTAMP,
    update_time     datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_site_slug (slug),
    UNIQUE KEY uk_vault_site_user_vault (user_id, local_vault_key)
) ENGINE = InnoDB COMMENT = 'Vault 官方发布站点';

CREATE TABLE IF NOT EXISTS vault_publish_page
(
    id           bigint(20)    NOT NULL COMMENT '页面快照 ID（雪花）',
    site_id      bigint(20)    NOT NULL COMMENT '所属站点 ID',
    rel_path     varchar(1024) NOT NULL COMMENT '库内相对路径（用于重建目录树）',
    permalink    varchar(512)           DEFAULT NULL COMMENT '可选自定义 URL 路径',
    title        varchar(255)  NOT NULL COMMENT '页面标题',
    content_hash varchar(80)   NOT NULL COMMENT '正文快照 SHA-256',
    content      longtext      NOT NULL COMMENT '页面 Markdown/文本快照',
    size_bytes   bigint(20)    NOT NULL DEFAULT 0 COMMENT '正文字节数',
    sort_order   int(11)       NOT NULL DEFAULT 0 COMMENT '同级排序',
    published_at datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近发布时间',
    update_time  datetime               DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vault_pub_page_site (site_id),
    UNIQUE KEY uk_vault_pub_page_path (site_id, rel_path(512)),
    KEY idx_vault_pub_page_permalink (site_id, permalink(255))
) ENGINE = InnoDB COMMENT = 'Vault 站点已发布页面';

CREATE TABLE IF NOT EXISTS vault_publish_asset
(
    id           bigint(20)    NOT NULL COMMENT '附件映射 ID（雪花）',
    owner_type   varchar(16)   NOT NULL COMMENT '归属类型（share / site）',
    owner_id     bigint(20)    NOT NULL COMMENT 'share_id 或 site_id',
    rel_path     varchar(1024) NOT NULL COMMENT 'Markdown 中引用的相对路径',
    content_hash varchar(80)   NOT NULL COMMENT '附件 SHA-256（sha256:hex）',
    mime_type    varchar(128)  NOT NULL DEFAULT 'application/octet-stream',
    size_bytes   bigint(20)    NOT NULL DEFAULT 0,
    content      mediumblob    NOT NULL COMMENT '附件二进制内容',
    create_time  datetime               DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_pub_asset (owner_type, owner_id, rel_path(512)),
    KEY idx_vault_pub_asset_hash (owner_type, owner_id, content_hash)
) ENGINE = InnoDB COMMENT = 'Vault 发布关联附件';
