-- =============================================================================
-- V38: Vault 发布敏感词库表（支持本地 DFA 事前拦截与转人工待审）
-- =============================================================================

CREATE TABLE IF NOT EXISTS vault_sensitive_word (
    id          BIGINT(20)   NOT NULL COMMENT '主键 ID（雪花算法）',
    word        VARCHAR(128) NOT NULL COMMENT '敏感词文本（小写归一化存储）',
    action      VARCHAR(16)  NOT NULL DEFAULT 'block' COMMENT '命中动作：block=直接拦截 / review=强制转人工审批',
    category    VARCHAR(32)  NOT NULL DEFAULT 'general' COMMENT '分类：illegal/porn/scam/abuse/general',
    enabled     CHAR(1)      NOT NULL DEFAULT '1' COMMENT '是否启用：1启用 0停用',
    remark      VARCHAR(255) DEFAULT NULL COMMENT '备注说明',
    create_time DATETIME     DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
    update_time DATETIME     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    PRIMARY KEY (id),
    UNIQUE KEY uk_vault_sensitive_word (word),
    KEY idx_vault_sensitive_enabled (enabled, action)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci COMMENT = 'Vault 发布敏感词库';
