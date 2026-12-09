-- 方案二：全局默认策略以「默认云端库数上限」替代「默认单库副本上限」。
-- 幂等：清理旧副本上限配置并重建云端库数上限配置。

DELETE FROM sys_config
WHERE config_key IN (
    'vault.sync.defaultReplicaLimit',
    'vault.sync.defaultVaultLimit'
);

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000206, 'Vault同步-默认单用户云端库数上限', 'vault.sync.defaultVaultLimit', '5', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '默认 5 个云端库，0 表示不限');
