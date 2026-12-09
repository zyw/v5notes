-- 方案二：配额改为「云端库数 + 总容量 + 单文件上限」，取消单库副本数配额限制。
-- 在 vault_user_quota 增加 vault_limit 字段（NULL 继承全局默认，0 表示不限）。

ALTER TABLE vault_user_quota
    ADD COLUMN vault_limit int DEFAULT NULL COMMENT '云端库数上限（NULL 继承全局默认，0 表示不限）' AFTER quota_bytes;
