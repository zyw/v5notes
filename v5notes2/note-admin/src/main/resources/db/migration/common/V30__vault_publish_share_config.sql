-- Vault 发布与分享功能全局参数开关（sys_config）。
-- 幂等：先按 config_key 清理再插入。

DELETE FROM sys_config
WHERE config_key IN (
    'vault.share.enable',
    'vault.publish.site.enable',
    'vault.publish.blockPublicReadWhenDisabled'
);

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000210, 'Vault发布-是否开启单篇笔记分享', 'vault.share.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true开启单篇分享(/vault/v1/shares)，false关闭'),
       (1761700000000000211, 'Vault发布-是否开启官方站点发布', 'vault.publish.site.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true开启库级站点发布(/vault/v1/sites)，false关闭'),
       (1761700000000000212, 'Vault发布-关闭功能时是否同步拦截存量公开访问', 'vault.publish.blockPublicReadWhenDisabled', 'true', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true时同步拦截/public/v1/s|p访问；false仅禁止新建/更新快照，允许存量只读与作者撤销');
