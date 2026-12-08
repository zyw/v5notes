-- 扩展市场目录新增插件封面图字段

ALTER TABLE vault_catalog_item
    ADD COLUMN cover_url varchar(500) DEFAULT NULL COMMENT '插件封面图 URL' AFTER author_url;
