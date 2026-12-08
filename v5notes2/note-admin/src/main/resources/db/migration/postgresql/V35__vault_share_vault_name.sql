-- 单篇分享记录补充本地库名称快照，便于跨库/跨设备集中管理时识别来源库（PostgreSQL 方言）

ALTER TABLE vault_share_note
    ADD COLUMN IF NOT EXISTS vault_name varchar(128) DEFAULT NULL;

COMMENT ON COLUMN vault_share_note.vault_name IS '本地库名称快照';
