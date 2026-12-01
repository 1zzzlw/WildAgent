-- 在已有 WildAgent 数据库中执行一次，历史会话的 category_id 默认为 NULL。
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS building_categories (
    id INTEGER NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(48) NOT NULL UNIQUE
) ENGINE=InnoDB CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

INSERT IGNORE INTO building_categories (name) VALUES ('公共建筑'), ('居住建筑');

ALTER TABLE conversation_sessions
    ADD COLUMN category_id INTEGER NULL,
    ADD CONSTRAINT fk_sessions_category
        FOREIGN KEY (category_id) REFERENCES building_categories (id) ON DELETE RESTRICT;
