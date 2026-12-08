-- Phase C：自定义域名绑定、站点发布历史回滚、每日访问统计（PostgreSQL 方言）

ALTER TABLE vault_publish_site
    ADD COLUMN IF NOT EXISTS custom_domain       varchar(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS domain_verify_token varchar(64)  DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS domain_verified     boolean      NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS domain_verified_at  timestamp    DEFAULT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_site_custom_domain ON vault_publish_site (custom_domain);

COMMENT ON COLUMN vault_publish_site.custom_domain IS '自定义域名（小写 FQDN）';
COMMENT ON COLUMN vault_publish_site.domain_verify_token IS 'DNS TXT 验证令牌';
COMMENT ON COLUMN vault_publish_site.domain_verified IS '域名是否已验证';
COMMENT ON COLUMN vault_publish_site.domain_verified_at IS '域名验证通过时间';

CREATE TABLE IF NOT EXISTS vault_publish_release
(
    id              bigint       NOT NULL,
    site_id         bigint       NOT NULL,
    version_no      integer      NOT NULL,
    summary         varchar(255)          DEFAULT NULL,
    published_count integer      NOT NULL DEFAULT 0,
    total_bytes     bigint       NOT NULL DEFAULT 0,
    snapshot_json   text         NOT NULL,
    create_time     timestamp             DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_vault_pub_release_site ON vault_publish_release (site_id, version_no);

COMMENT ON TABLE vault_publish_release IS 'Vault 站点发布历史版本';
COMMENT ON COLUMN vault_publish_release.id IS '发布版本 ID（雪花）';
COMMENT ON COLUMN vault_publish_release.site_id IS '所属站点 ID';
COMMENT ON COLUMN vault_publish_release.version_no IS '递增版本号';
COMMENT ON COLUMN vault_publish_release.summary IS '版本摘要';
COMMENT ON COLUMN vault_publish_release.published_count IS '该版本已上线页面数';
COMMENT ON COLUMN vault_publish_release.total_bytes IS '该版本总字节数';
COMMENT ON COLUMN vault_publish_release.snapshot_json IS '完整页面快照 JSON（含 content）';

CREATE TABLE IF NOT EXISTS vault_publish_daily_stat
(
    id          bigint      NOT NULL,
    owner_type  varchar(16) NOT NULL,
    owner_id    bigint      NOT NULL,
    stat_date   char(10)    NOT NULL,
    view_count  bigint      NOT NULL DEFAULT 0,
    update_time timestamp            DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_pub_daily_stat ON vault_publish_daily_stat (owner_type, owner_id, stat_date);

COMMENT ON TABLE vault_publish_daily_stat IS 'Vault 发布每日访问统计';
COMMENT ON COLUMN vault_publish_daily_stat.id IS '统计 ID（雪花）';
COMMENT ON COLUMN vault_publish_daily_stat.owner_type IS '归属类型（share / site）';
COMMENT ON COLUMN vault_publish_daily_stat.owner_id IS 'share_id 或 site_id';
COMMENT ON COLUMN vault_publish_daily_stat.stat_date IS '统计日期 YYYY-MM-DD';
COMMENT ON COLUMN vault_publish_daily_stat.view_count IS '当日访问次数';
