-- 配额增加「笔记数量上限」维度（MySQL 方言）。
-- 在 vault_user_quota 增加 note_limit 字段（NULL 继承全局默认，0 表示不限）。

ALTER TABLE vault_user_quota
    ADD COLUMN note_limit int DEFAULT NULL COMMENT '云端笔记数上限（NULL 继承全局默认，0 表示不限）' AFTER vault_limit;
