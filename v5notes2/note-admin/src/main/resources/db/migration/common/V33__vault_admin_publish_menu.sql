-- Vault 同步管理端：发布与分享管理菜单及按钮权限。
-- 挂在「Vault 同步」(menu_id = 1849657043265905000) 下，排在「扩展市场」(6) 之后。
-- 幂等：先按 menu_id 清理再插入。

DELETE FROM sys_role_menu
WHERE menu_id IN (
    1849657043265905007,
    1849657043265905060,
    1849657043265905061,
    1849657043265905062,
    1849657043265905063,
    1849657043265905064
);

DELETE FROM sys_menu
WHERE menu_id IN (
    1849657043265905007,
    1849657043265905060,
    1849657043265905061,
    1849657043265905062,
    1849657043265905063,
    1849657043265905064
);

-- 二级菜单：发布与分享
INSERT INTO sys_menu (menu_id, menu_name, parent_id, order_num, path, component, query_param, is_frame, is_cache,
                      menu_type, visible, status, perms, icon, active_menu, ext,
                      create_dept, create_by, create_time, update_by, update_time, remark)
VALUES (1849657043265905007, '发布与分享', 1849657043265905000, 7, 'publish', 'vault/publish/index', '', 'N', 'Y', 'C', '0', '0',
        'vault:publish:list', 'link', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, 'Vault 单篇分享、站点发布与功能开关管理');

-- 按钮权限
INSERT INTO sys_menu (menu_id, menu_name, parent_id, order_num, path, component, query_param, is_frame, is_cache,
                      menu_type, visible, status, perms, icon, active_menu, ext,
                      create_dept, create_by, create_time, update_by, update_time, remark)
VALUES (1849657043265905060, '发布详情查询', 1849657043265905007, 1, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:query', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, ''),
       (1849657043265905061, '发布正文预览', 1849657043265905007, 2, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:content', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, ''),
       (1849657043265905062, '发布开关配置', 1849657043265905007, 3, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:config', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, ''),
       (1849657043265905063, '分享与站点治理', 1849657043265905007, 4, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:manage', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, ''),
       (1849657043265905064, '分享撤销与站点删除', 1849657043265905007, 5, '', '', '', 'N', 'Y', 'F', '0', '0',
        'vault:publish:remove', '#', '', '', 1761000000000000103, 1761100000000000001, CURRENT_TIMESTAMP, NULL, NULL, '');

-- 授予超级管理员角色
INSERT INTO sys_role_menu (role_id, menu_id)
SELECT 1, menu_id
FROM sys_menu
WHERE menu_id IN (
    1849657043265905007,
    1849657043265905060,
    1849657043265905061,
    1849657043265905062,
    1849657043265905063,
    1849657043265905064
)
  AND NOT EXISTS (SELECT 1
                  FROM sys_role_menu rm
                  WHERE rm.role_id = 1
                    AND rm.menu_id = sys_menu.menu_id);
