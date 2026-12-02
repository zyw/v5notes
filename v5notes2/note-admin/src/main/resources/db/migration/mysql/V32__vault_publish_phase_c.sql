-- Phase C：自定义域名绑定、站点发布历史回滚、每日访问统计

ALTER TABLE vault_publish_site
    ADD COLUMN custom_domain       varchar(255) DEFAULT NULL COMMENT '自定义域名（小写 FQDN）',
    ADD COLUMN domain_verify_token varchar(64)  DEFAULT NULL COMMENT 'DNS TXT 验证令牌',
    ADD COLUMN domain_verified     tinyint(1)   NOT NULL DEFAULT 0 COMMENT '域名是否已验证',
    ADD COLUMN domain_verified_at  datetime     DEFAULT NULL COMMENT '域名验证通过时间',
    ADD UNIQUE KEY uk_vault_site_custom_domain (custom_domain);

CREATE TABLE IF NOT EXISTS vault_publish_release
(
    id              bigint(20)   NOT NULL COMMENT '发布版本 ID（雪花）',
    site_id         bigint(20)   NOT NULL COMMENT '所属站点 ID',
    version_no      int(11)      NOT NULL COMMENT '递增版本号',
    summary         varchar(255)          DEFAULT NULL COMMENT '版本摘要',
    published_count int(11)      NOT NULL DEFAULT 0 COMMENT '该版本已上线页面数',
    total_bytes     bigint(20)   NOT NULL DEFAULT 0 COMMENT '该版本总字节数',
    snapshot_json   longtext     NOT NULL COMMENT '完整页面快照 JSON（含 content）',
    create_time     datetime              DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vault_pub_release_site (site_id, version_no)
) ENGINE = InnoDB COMMENT = 'Vault 站点发布历史版本';

CREATE TABLE IF NOT EXISTS vault_publish_daily_stat
(
    id          bigint(20)  NOT NULL COMMENT '统计 ID（雪花）',
    owner_type  varchar(16) NOT NULL COMMENT '归属类型（share / site）',
    owner_id    bigint(20)  NOT NULL COMMENT 'share_id 或 site_id',
    stat_date   char(10)    NOT NULL COMMENT '统计日期 YYYY-MM-DD',
    view_count  bigint(20)  NOT NULL DEFAULT 0 COMMENT '当日访问次数',
    update_time datetime             DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_pub_daily_stat (owner_type, owner_id, stat_date)
) ENGINE = InnoDB COMMENT = 'Vault 发布每日访问统计';
