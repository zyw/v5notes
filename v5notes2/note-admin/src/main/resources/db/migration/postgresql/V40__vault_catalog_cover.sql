-- 扩展市场目录新增插件封面图字段

ALTER TABLE vault_catalog_item
    ADD COLUMN IF NOT EXISTS cover_url varchar(500) DEFAULT NULL;

COMMENT ON COLUMN vault_catalog_item.cover_url IS '插件封面图 URL';
