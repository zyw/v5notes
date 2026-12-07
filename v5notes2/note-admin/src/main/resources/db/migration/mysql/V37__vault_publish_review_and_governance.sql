-- Vault 发布与分享审批流、用户发布封禁、公开内容举报与审批审计表（MySQL）

ALTER TABLE vault_share_note
    ADD COLUMN review_status varchar(16)  NOT NULL DEFAULT 'approved' COMMENT '审批状态（approved/pending/rejected）' AFTER status,
    ADD COLUMN review_remark varchar(500)          DEFAULT NULL COMMENT '审批驳回原因或备注' AFTER review_status,
    ADD COLUMN submitted_at  datetime              DEFAULT NULL COMMENT '最近提交审核时间' AFTER review_remark,
    ADD COLUMN reviewed_by   bigint(20)            DEFAULT NULL COMMENT '最近审核人 ID' AFTER submitted_at,
    ADD COLUMN reviewed_at   datetime              DEFAULT NULL COMMENT '最近审核时间' AFTER reviewed_by,
    ADD KEY idx_vault_share_review (review_status, submitted_at);

ALTER TABLE vault_publish_site
    ADD COLUMN review_status varchar(16)  NOT NULL DEFAULT 'approved' COMMENT '审批状态（approved/pending/rejected）' AFTER visibility,
    ADD COLUMN review_remark varchar(500)          DEFAULT NULL COMMENT '审批驳回原因或备注' AFTER review_status,
    ADD COLUMN submitted_at  datetime              DEFAULT NULL COMMENT '最近提交审核时间' AFTER review_remark,
    ADD COLUMN reviewed_by   bigint(20)            DEFAULT NULL COMMENT '最近审核人 ID' AFTER submitted_at,
    ADD COLUMN reviewed_at   datetime              DEFAULT NULL COMMENT '最近审核时间' AFTER reviewed_by,
    ADD KEY idx_vault_site_review (review_status, submitted_at);

ALTER TABLE vault_user_quota
    ADD COLUMN publish_banned     char(1)      NOT NULL DEFAULT '0' COMMENT '是否禁止发布与分享（0正常 1封禁）',
    ADD COLUMN publish_ban_reason varchar(255)          DEFAULT NULL COMMENT '发布封禁原因',
    ADD COLUMN publish_ban_until  datetime              DEFAULT NULL COMMENT '封禁截止时间（NULL表示永久）';

CREATE TABLE IF NOT EXISTS vault_publish_report
(
    id            bigint(20)    NOT NULL COMMENT '举报记录 ID（雪花）',
    owner_type    varchar(16)   NOT NULL COMMENT '被举报目标类型（share/site）',
    owner_id      bigint(20)    NOT NULL COMMENT 'share_id 或 site_id',
    page_path     varchar(1024)          DEFAULT NULL COMMENT '站点内具体页面路径（可选）',
    reason_type   varchar(32)   NOT NULL COMMENT '举报原因分类（illegal/porn/scam/copyright/other）',
    description   varchar(1000)          DEFAULT NULL COMMENT '补充说明',
    reporter_ip   varchar(64)            DEFAULT NULL COMMENT '举报人 IP',
    status        varchar(16)   NOT NULL DEFAULT 'pending' COMMENT '处理状态（pending/resolved/ignored）',
    handle_action varchar(32)            DEFAULT NULL COMMENT '处置动作（ignore/takedown/takedown_and_ban）',
    handle_remark varchar(500)           DEFAULT NULL COMMENT '处置备注',
    handled_by    bigint(20)             DEFAULT NULL COMMENT '处置人 ID',
    handled_at    datetime               DEFAULT NULL COMMENT '处置时间',
    create_time   datetime      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vault_report_status (status, create_time),
    KEY idx_vault_report_owner (owner_type, owner_id)
) ENGINE = InnoDB COMMENT = 'Vault 公开内容举报记录';

CREATE TABLE IF NOT EXISTS vault_publish_review_log
(
    id          bigint(20)   NOT NULL COMMENT '日志 ID（雪花）',
    owner_type  varchar(16)  NOT NULL COMMENT '目标类型（share/site）',
    owner_id    bigint(20)   NOT NULL COMMENT 'share_id 或 site_id',
    action      varchar(16)  NOT NULL COMMENT '动作（submit/approve/reject）',
    operator_id bigint(20)            DEFAULT NULL COMMENT '操作人 ID',
    remark      varchar(500)          DEFAULT NULL COMMENT '备注或驳回原因',
    create_time datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_vault_review_log_owner (owner_type, owner_id, create_time)
) ENGINE = InnoDB COMMENT = 'Vault 发布审批审计日志';
