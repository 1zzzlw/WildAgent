-- 为会话游标分页和最近更新会话恢复补充索引。
ALTER TABLE conversation_sessions
    ADD INDEX ix_sessions_created_id (created_at DESC, session_id),
    ADD INDEX ix_sessions_owner_created_id (owner_id, created_at DESC, session_id),
    ADD INDEX ix_sessions_updated_id (updated_at DESC, session_id DESC);
