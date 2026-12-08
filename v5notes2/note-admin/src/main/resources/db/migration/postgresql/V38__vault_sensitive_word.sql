-- =============================================================================
-- V38: Vault 发布敏感词库表（支持本地 DFA 事前拦截与转人工待审，PostgreSQL 方言）
-- =============================================================================

CREATE TABLE IF NOT EXISTS vault_sensitive_word
(
    id          bigint       NOT NULL,
    word        varchar(128) NOT NULL,
    action      varchar(16)  NOT NULL DEFAULT 'block',
    category    varchar(32)  NOT NULL DEFAULT 'general',
    enabled     char(1)      NOT NULL DEFAULT '1',
    remark      varchar(255)          DEFAULT NULL,
    create_time timestamp             DEFAULT CURRENT_TIMESTAMP,
    update_time timestamp             DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_vault_sensitive_word ON vault_sensitive_word (word);
CREATE INDEX IF NOT EXISTS idx_vault_sensitive_enabled ON vault_sensitive_word (enabled, action);

COMMENT ON TABLE vault_sensitive_word IS 'Vault 发布敏感词库';
COMMENT ON COLUMN vault_sensitive_word.id IS '主键 ID（雪花算法）';
COMMENT ON COLUMN vault_sensitive_word.word IS '敏感词文本（小写归一化存储）';
COMMENT ON COLUMN vault_sensitive_word.action IS '命中动作：block=直接拦截 / review=强制转人工审批';
COMMENT ON COLUMN vault_sensitive_word.category IS '分类：illegal/porn/scam/abuse/general';
COMMENT ON COLUMN vault_sensitive_word.enabled IS '是否启用：1启用 0停用';
COMMENT ON COLUMN vault_sensitive_word.remark IS '备注说明';
COMMENT ON COLUMN vault_sensitive_word.create_time IS '创建时间';
COMMENT ON COLUMN vault_sensitive_word.update_time IS '更新时间';
