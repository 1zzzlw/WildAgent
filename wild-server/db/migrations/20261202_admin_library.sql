-- 升级前先完成 20261201_building_categories.sql，暂停业务写入后执行一次。
SET NAMES utf8mb4;

ALTER TABLE blueprints ADD COLUMN category_id INTEGER NULL,
    ADD CONSTRAINT fk_blueprints_category FOREIGN KEY (category_id) REFERENCES building_categories (id) ON DELETE RESTRICT;
UPDATE blueprints b JOIN conversation_sessions s ON b.session_id = s.session_id
    SET b.category_id = s.category_id WHERE s.category_id IS NOT NULL;
UPDATE conversation_sessions s SET category_id = NULL
    WHERE category_id IS NOT NULL AND EXISTS (SELECT 1 FROM blueprints b WHERE b.session_id = s.session_id);

CREATE TABLE IF NOT EXISTS operation_receipts (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    resource VARCHAR(255) NOT NULL DEFAULT '',
    session_id VARCHAR(128) NULL,
    fingerprint VARCHAR(64) NULL
) ENGINE=InnoDB CHARSET=utf8mb4 COLLATE utf8mb4_bin;
-- 老版本对 AI 请求和蓝图保存使用操作记录主键防重放。
INSERT IGNORE INTO operation_receipts (id, resource, session_id, fingerprint)
SELECT id, resource, session_id, JSON_UNQUOTE(JSON_EXTRACT(details, '$.fingerprint'))
FROM audit_logs WHERE request_id IS NOT NULL OR action IN ('blueprint.edit', 'blueprint.save', 'blueprint.ai_apply', 'ai.usage');
