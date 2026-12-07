-- Vault 发布与分享审批流及安全合规全局参数（sys_config）与管理端按钮权限（sys_menu）。
-- 幂等：先按 config_key / menu_id 清理再插入。

DELETE FROM sys_config
WHERE config_key IN (
    'vault.publish.review.enable',
    'vault.publish.review.notifyAdminEmail',
    'vault.publish.adminBaseUrl',
    'vault.publish.allowedAssetMimes',
    'vault.publish.sensitiveWord.enable'
);

INSERT INTO sys_config (config_id, config_name, config_key, config_value, config_type, create_dept, create_by, create_time, remark)
VALUES (1761700000000000213, 'Vault发布-是否开启发布审批', 'vault.publish.review.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true开启发布审批，单篇分享与public/unlisted站点提交后进入pending，审批通过才可公开访问'),
       (1761700000000000214, 'Vault发布-审批通知管理员邮箱', 'vault.publish.review.notifyAdminEmail', '', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '待审邮件收件人，多个用逗号或分号分隔；留空时自动发送到超级管理员邮箱'),
       (1761700000000000215, 'Vault发布-管理后台访问基地址', 'vault.publish.adminBaseUrl', '', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '用于拼接审批邮件中的直达链接（如 https://admin.v5ai.xin）'),
       (1761700000000000216, 'Vault发布-允许公开发布的附件MIME白名单', 'vault.publish.allowedAssetMimes', 'image/png,image/jpeg,image/webp,image/gif,image/avif,application/pdf,audio/mpeg,audio/mp4,audio/ogg,audio/wav,video/mp4,video/webm', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, '允许上传到公开分享与站点的附件MIME白名单（逗号分隔，支持通配符如 image/*）'),
       (1761700000000000217, 'Vault发布-是否开启本地敏感词事前拦截', 'vault.publish.sensitiveWord.enable', 'false', 'Y', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, 'true时发布前执行本地敏感词检测');

DELETE FROM sys_role_menu
WHERE menu_id IN (
    1849657043265905065,
    1849657043265905066
);

DELETE FROM sys_menu
WHERE menu_id IN (
    1849657043265905065,
    1849657043265905066
);

INSERT INTO sys_menu (menu_id, menu_name, parent_id, order_num, path, component, query_param, is_frame, is_cache,
                      menu_type, visible, status, perms, icon, active_menu, ext,
                      create_dept, create_by, create_time, update_by, update_time, remark)
VALUES (1849657043265905065, '发布审批操作', 1849657043265905007, 6, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:review', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, '审批通过或驳回待审分享与站点'),
       (1849657043265905066, '内容举报处置', 1849657043265905007, 7, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:report', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, '查看与处置公开阅读页提交的举报');

INSERT INTO sys_role_menu (role_id, menu_id)
SELECT 1, menu_id
FROM sys_menu
WHERE menu_id IN (
    1849657043265905065,
    1849657043265905066
)
  AND NOT EXISTS (SELECT 1
                  FROM sys_role_menu rm
                  WHERE rm.role_id = 1
                    AND rm.menu_id = sys_menu.menu_id);
