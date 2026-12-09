-- Vault 笔记历史版本快照表（用于版本历史列表、预览与按保留上限自动清理）

CREATE TABLE IF NOT EXISTS vault_file_version
(
    id           bigint(20)  NOT NULL COMMENT '快照 ID（雪花）',
    vault_id     bigint(20)  NOT NULL COMMENT '云端库 ID',
    file_id      bigint(20)  NOT NULL COMMENT '文件 ID',
    rev          bigint(20)  NOT NULL COMMENT '版本号',
    file_type    varchar(16) NOT NULL DEFAULT 'note' COMMENT 'note/config',
    content_hash varchar(80)          DEFAULT NULL COMMENT '内容哈希',
    size_bytes   bigint(20)  NOT NULL DEFAULT 0 COMMENT '正文字节数',
    content      longtext             NULL COMMENT '历史正文快照（UTF-8）',
    captured_at  datetime    NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '快照时间',
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_file_version_file_rev (file_id, rev),
    KEY idx_vault_file_version_vault_file (vault_id, file_id, rev)
) ENGINE = InnoDB COMMENT = 'Vault 文件历史版本快照';
