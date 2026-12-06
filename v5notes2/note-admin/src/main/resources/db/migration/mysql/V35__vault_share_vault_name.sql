-- 单篇分享记录补充本地库名称快照，便于跨库/跨设备集中管理时识别来源库

ALTER TABLE vault_share_note
    ADD COLUMN vault_name varchar(128) DEFAULT NULL COMMENT '本地库名称快照' AFTER local_vault_key;
