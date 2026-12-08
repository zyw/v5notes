-- 不公开链接（unlisted）独立随机访问密钥（PostgreSQL 方言）

ALTER TABLE vault_publish_site
    ADD COLUMN IF NOT EXISTS access_key varchar(64) DEFAULT NULL;

COMMENT ON COLUMN vault_publish_site.access_key IS '不公开链接访问密钥（unlisted 使用）';

UPDATE vault_publish_site
SET access_key = LEFT(md5(random()::text || clock_timestamp()::text || id::text), 20)
WHERE visibility = 'unlisted'
  AND (access_key IS NULL OR access_key = '');
