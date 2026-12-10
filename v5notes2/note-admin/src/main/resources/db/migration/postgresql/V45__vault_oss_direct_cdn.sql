-- Vault 附件与公开资源对象存储直传与 CDN 分发（设计 docs/vault-oss-direct-cdn-design.md）

CREATE TABLE IF NOT EXISTS vault_asset_upload_pending
(
    upload_id         varchar(64)   NOT NULL,
    user_id           bigint        NOT NULL,
    vault_id          bigint                 DEFAULT NULL,
    scope             varchar(16)   NOT NULL DEFAULT 'sync',
    owner_type        varchar(16)            DEFAULT NULL,
    owner_id          bigint                 DEFAULT NULL,
    rel_path          varchar(1024)          DEFAULT NULL,
    sha256            varchar(80)   NOT NULL,
    size_bytes        bigint        NOT NULL DEFAULT 0,
    mime_type         varchar(128)           DEFAULT NULL,
    config_id         bigint                 DEFAULT NULL,
    storage_key       varchar(512)  NOT NULL,
    visibility_bucket varchar(16)            DEFAULT NULL,
    status            varchar(16)   NOT NULL DEFAULT 'pending',
    expires_at        timestamp     NOT NULL,
    create_time       timestamp     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (upload_id)
);

CREATE INDEX IF NOT EXISTS idx_vault_pending_status_exp ON vault_asset_upload_pending (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_vault_pending_user_vault ON vault_asset_upload_pending (user_id, vault_id);
COMMENT ON TABLE vault_asset_upload_pending IS 'Vault 附件直传待确认记录（孤儿 GC 依据）';

ALTER TABLE vault_publish_asset
    ALTER COLUMN content DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS storage_backend varchar(16) NOT NULL DEFAULT 'db',
    ADD COLUMN IF NOT EXISTS config_id bigint DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS storage_key varchar(512) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS visibility_bucket varchar(16) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS cdn_url varchar(512) DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_publish_asset_backend ON vault_publish_asset (storage_backend, owner_type, owner_id);
