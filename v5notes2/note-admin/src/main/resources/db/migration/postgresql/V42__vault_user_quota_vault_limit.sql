-- 方案二：配额改为「云端库数 + 总容量 + 单文件上限」，取消单库副本数配额限制（PostgreSQL 方言）。

ALTER TABLE vault_user_quota
    ADD COLUMN IF NOT EXISTS vault_limit integer DEFAULT NULL;

COMMENT ON COLUMN vault_user_quota.vault_limit IS '云端库数上限（NULL 继承全局默认，0 表示不限）';
