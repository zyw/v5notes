-- 调整全局默认免费配额（总容量 512MB / 云端库 2 / 笔记数 5 / 单文件 10MB）并新增笔记数上限配置。
-- 幂等：更新既有全局默认参数并重建 defaultNoteLimit 配置。

UPDATE sys_config
SET config_value = '536870912',
    remark       = '默认 512MB，用户级未覆盖时生效',
    update_time  = CURRENT_TIMESTAMP
WHERE config_key = 'vault.sync.defaultQuotaBytes';

UPDATE sys_config
SET config_value = '2',
    remark       = '默认 2 个云端库，0 表示不限',
    update_time  = CURRENT_TIMESTAMP
WHERE config_key = 'vault.sync.defaultVaultLimit';

UPDATE sys_config
SET config_value = '10485760',
    remark       = '默认 10MB，不超过 spring.servlet.multipart.max-file-size',
    update_time  = CURRENT_TIMESTAMP
WHERE config_key = 'vault.sync.defaultMaxFileBytes';

DELETE FROM sys_config
WHERE config_key = 'vault.sync.defaultNoteLimit';

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000207, 'Vault同步-默认单用户云端笔记数上限', 'vault.sync.defaultNoteLimit', '5', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '默认 5 篇云端笔记，0 表示不限');
