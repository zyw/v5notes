-- Vault 发布与分享公开阅读页免责声明（中英文）全局参数（sys_config）。
-- 幂等：先按 config_key 清理再插入。

DELETE FROM sys_config
WHERE config_key IN (
    'vault.publish.disclaimer.zh',
    'vault.publish.disclaimer.en'
);

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000218, 'Vault发布-公开页免责声明（中文）', 'vault.publish.disclaimer.zh', '本文由用户自行发布，不代表 V5Notes 立场', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '公开分享与站点阅读页底部展示的中文免责声明，中英文均留空时隐藏'),
       (1761700000000000219, 'Vault发布-公开页免责声明（英文）', 'vault.publish.disclaimer.en', 'Published by the user. Views expressed do not represent V5Notes.', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '公开分享与站点阅读页底部展示的英文免责声明，中英文均留空时隐藏');
