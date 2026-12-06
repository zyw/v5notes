-- 不公开链接（unlisted）独立随机访问密钥

ALTER TABLE vault_publish_site
    ADD COLUMN access_key varchar(64) DEFAULT NULL COMMENT '不公开链接访问密钥（unlisted 使用）';

UPDATE vault_publish_site
SET access_key = LEFT(REPLACE(UUID(), '-', ''), 20)
WHERE visibility = 'unlisted'
  AND (access_key IS NULL OR access_key = '');
