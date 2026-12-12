-- 配额增加「笔记数量上限」维度（PostgreSQL 方言）。

ALTER TABLE vault_user_quota
    ADD COLUMN IF NOT EXISTS note_limit integer DEFAULT NULL;

COMMENT ON COLUMN vault_user_quota.note_limit IS '云端笔记数上限（NULL 继承全局默认，0 表示不限）';
