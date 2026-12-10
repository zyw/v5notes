-- Vault 附件与公开资源对象存储直传与 CDN 分发（设计 docs/vault-oss-direct-cdn-design.md）

CREATE TABLE IF NOT EXISTS vault_asset_upload_pending
(
    upload_id         varchar(64)   NOT NULL COMMENT '直传会话 ID（UUID）',
    user_id           bigint(20)    NOT NULL COMMENT '用户 ID',
    vault_id          bigint(20)             DEFAULT NULL COMMENT '云端库 ID（scope=sync 时必填）',
    scope             varchar(16)   NOT NULL DEFAULT 'sync' COMMENT '用途：sync / publish',
    owner_type        varchar(16)            DEFAULT NULL COMMENT '公开资源归属：share / site',
    owner_id          bigint(20)             DEFAULT NULL COMMENT '公开资源归属 ID',
    rel_path          varchar(1024)          DEFAULT NULL COMMENT '公开资源相对路径',
    sha256            varchar(80)   NOT NULL COMMENT '规范化 sha256:<hex>',
    size_bytes        bigint(20)    NOT NULL DEFAULT 0 COMMENT '声明字节数',
    mime_type         varchar(128)           DEFAULT NULL COMMENT 'MIME 类型',
    config_id         bigint(20)             DEFAULT NULL COMMENT '存储配置 ID',
    storage_key       varchar(512)  NOT NULL COMMENT '对象存储键',
    visibility_bucket varchar(16)            DEFAULT NULL COMMENT '目标桶可见性：private / public',
    status            varchar(16)   NOT NULL DEFAULT 'pending' COMMENT 'pending / committed / expired / aborted',
    expires_at        datetime      NOT NULL COMMENT '预签名过期时间',
    create_time       datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    PRIMARY KEY (upload_id),
    KEY idx_vault_pending_status_exp (status, expires_at),
    KEY idx_vault_pending_user_vault (user_id, vault_id)
) ENGINE = InnoDB COMMENT = 'Vault 附件直传待确认记录（孤儿 GC 依据）';

ALTER TABLE vault_publish_asset
    MODIFY COLUMN content longblob NULL COMMENT '附件二进制内容（storage_backend=db 时非空）',
    ADD COLUMN storage_backend varchar(16) NOT NULL DEFAULT 'db' COMMENT 'db / oss' AFTER size_bytes,
    ADD COLUMN config_id bigint(20) DEFAULT NULL COMMENT 'OSS 存储配置 ID' AFTER storage_backend,
    ADD COLUMN storage_key varchar(512) DEFAULT NULL COMMENT 'OSS 对象键' AFTER config_id,
    ADD COLUMN visibility_bucket varchar(16) DEFAULT NULL COMMENT 'private / public' AFTER storage_key,
    ADD COLUMN cdn_url varchar(512) DEFAULT NULL COMMENT 'CDN 完整 URL（仅 public 桶）' AFTER visibility_bucket,
    ADD KEY idx_publish_asset_backend (storage_backend, owner_type, owner_id);
