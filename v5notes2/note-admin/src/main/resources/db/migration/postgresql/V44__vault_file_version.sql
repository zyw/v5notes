-- Vault 笔记历史版本快照表（用于版本历史列表、预览与按保留上限自动清理）

CREATE TABLE IF NOT EXISTS vault_file_version
(
    id           bigint      NOT NULL,
    vault_id     bigint      NOT NULL,
    file_id      bigint      NOT NULL,
    rev          bigint      NOT NULL,
    file_type    varchar(16) NOT NULL DEFAULT 'note',
    content_hash varchar(80)          DEFAULT NULL,
    size_bytes   bigint      NOT NULL DEFAULT 0,
    content      text                 NULL,
    captured_at  timestamp   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    CONSTRAINT uk_vault_file_version_file_rev UNIQUE (file_id, rev)
);

CREATE INDEX IF NOT EXISTS idx_vault_file_version_vault_file ON vault_file_version (vault_id, file_id, rev);
COMMENT ON TABLE vault_file_version IS 'Vault 文件历史版本快照';
