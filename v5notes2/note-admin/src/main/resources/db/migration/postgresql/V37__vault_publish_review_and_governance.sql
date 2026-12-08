-- Vault 发布与分享审批流、用户发布封禁、公开内容举报与审批审计表（PostgreSQL 方言）

ALTER TABLE vault_share_note
    ADD COLUMN IF NOT EXISTS review_status varchar(16)  NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS review_remark varchar(500)          DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS submitted_at  timestamp             DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reviewed_by   bigint                DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at   timestamp             DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_vault_share_review ON vault_share_note (review_status, submitted_at);

COMMENT ON COLUMN vault_share_note.review_status IS '审批状态（approved/pending/rejected）';
COMMENT ON COLUMN vault_share_note.review_remark IS '审批驳回原因或备注';
COMMENT ON COLUMN vault_share_note.submitted_at IS '最近提交审核时间';
COMMENT ON COLUMN vault_share_note.reviewed_by IS '最近审核人 ID';
COMMENT ON COLUMN vault_share_note.reviewed_at IS '最近审核时间';

ALTER TABLE vault_publish_site
    ADD COLUMN IF NOT EXISTS review_status varchar(16)  NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS review_remark varchar(500)          DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS submitted_at  timestamp             DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reviewed_by   bigint                DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at   timestamp             DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_vault_site_review ON vault_publish_site (review_status, submitted_at);

COMMENT ON COLUMN vault_publish_site.review_status IS '审批状态（approved/pending/rejected）';
COMMENT ON COLUMN vault_publish_site.review_remark IS '审批驳回原因或备注';
COMMENT ON COLUMN vault_publish_site.submitted_at IS '最近提交审核时间';
COMMENT ON COLUMN vault_publish_site.reviewed_by IS '最近审核人 ID';
COMMENT ON COLUMN vault_publish_site.reviewed_at IS '最近审核时间';

ALTER TABLE vault_user_quota
    ADD COLUMN IF NOT EXISTS publish_banned     char(1)      NOT NULL DEFAULT '0',
    ADD COLUMN IF NOT EXISTS publish_ban_reason varchar(255)          DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS publish_ban_until  timestamp             DEFAULT NULL;

COMMENT ON COLUMN vault_user_quota.publish_banned IS '是否禁止发布与分享（0正常 1封禁）';
COMMENT ON COLUMN vault_user_quota.publish_ban_reason IS '发布封禁原因';
COMMENT ON COLUMN vault_user_quota.publish_ban_until IS '封禁截止时间（NULL表示永久）';

CREATE TABLE IF NOT EXISTS vault_publish_report
(
    id            bigint        NOT NULL,
    owner_type    varchar(16)   NOT NULL,
    owner_id      bigint        NOT NULL,
    page_path     varchar(1024)          DEFAULT NULL,
    reason_type   varchar(32)   NOT NULL,
    description   varchar(1000)          DEFAULT NULL,
    reporter_ip   varchar(64)            DEFAULT NULL,
    status        varchar(16)   NOT NULL DEFAULT 'pending',
    handle_action varchar(32)            DEFAULT NULL,
    handle_remark varchar(500)           DEFAULT NULL,
    handled_by    bigint                 DEFAULT NULL,
    handled_at    timestamp              DEFAULT NULL,
    create_time   timestamp     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_vault_report_status ON vault_publish_report (status, create_time);
CREATE INDEX IF NOT EXISTS idx_vault_report_owner ON vault_publish_report (owner_type, owner_id);

COMMENT ON TABLE vault_publish_report IS 'Vault 公开内容举报记录';
COMMENT ON COLUMN vault_publish_report.id IS '举报记录 ID（雪花）';
COMMENT ON COLUMN vault_publish_report.owner_type IS '被举报目标类型（share/site）';
COMMENT ON COLUMN vault_publish_report.owner_id IS 'share_id 或 site_id';
COMMENT ON COLUMN vault_publish_report.page_path IS '站点内具体页面路径（可选）';
COMMENT ON COLUMN vault_publish_report.reason_type IS '举报原因分类（illegal/porn/scam/copyright/other）';
COMMENT ON COLUMN vault_publish_report.description IS '补充说明';
COMMENT ON COLUMN vault_publish_report.reporter_ip IS '举报人 IP';
COMMENT ON COLUMN vault_publish_report.status IS '处理状态（pending/resolved/ignored）';
COMMENT ON COLUMN vault_publish_report.handle_action IS '处置动作（ignore/takedown/takedown_and_ban）';
COMMENT ON COLUMN vault_publish_report.handle_remark IS '处置备注';
COMMENT ON COLUMN vault_publish_report.handled_by IS '处置人 ID';
COMMENT ON COLUMN vault_publish_report.handled_at IS '处置时间';

CREATE TABLE IF NOT EXISTS vault_publish_review_log
(
    id          bigint       NOT NULL,
    owner_type  varchar(16)  NOT NULL,
    owner_id    bigint       NOT NULL,
    action      varchar(16)  NOT NULL,
    operator_id bigint                DEFAULT NULL,
    remark      varchar(500)          DEFAULT NULL,
    create_time timestamp    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_vault_review_log_owner ON vault_publish_review_log (owner_type, owner_id, create_time);

COMMENT ON TABLE vault_publish_review_log IS 'Vault 发布审批审计日志';
COMMENT ON COLUMN vault_publish_review_log.id IS '日志 ID（雪花）';
COMMENT ON COLUMN vault_publish_review_log.owner_type IS '目标类型（share/site）';
COMMENT ON COLUMN vault_publish_review_log.owner_id IS 'share_id 或 site_id';
COMMENT ON COLUMN vault_publish_review_log.action IS '动作（submit/approve/reject）';
COMMENT ON COLUMN vault_publish_review_log.operator_id IS '操作人 ID';
COMMENT ON COLUMN vault_publish_review_log.remark IS '备注或驳回原因';
