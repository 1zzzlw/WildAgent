from __future__ import annotations

from collections.abc import Callable
from pathlib import PurePosixPath
import re
from zlib import decompress

from sqlalchemy import LargeBinary, Text, delete, func, insert, select, type_coerce, update

from app.infrastructure.persistence.database import database
from app.infrastructure.persistence.repositories.building_categories import latest_blueprint, latest_blueprint_query, validate_category
from app.infrastructure.persistence.schema import blueprints
from app.infrastructure.persistence.repositories.conversations import ensure_session
from app.infrastructure.persistence.repositories.conversations import now_ms
from app.infrastructure.persistence.repositories.conversations import visible_to
from app.application.errors import ApplicationError
from app.infrastructure.persistence.repositories.errors import BlueprintLocked, OperationConflict
from app.infrastructure.persistence.repositories.activity import append_audit, charge_usage, event_id, fingerprint, lock_account
from app.infrastructure.persistence.repositories.blueprint_changes import content_fingerprint, describe_changes
from app.infrastructure.persistence.repositories.locks import assert_row_unlocked, assert_session_unlocked
from app.infrastructure.persistence.schema import operation_receipts, sessions

SUMMARY_COLUMNS = [blueprints.c[key] for key in (
    "filename", "session_id", "category_id", "name", "elements_count", "components_count", "locked", "locked_at", "created_at", "updated_at")]


def validate_filename(filename: str) -> str:
    if (len(filename) > 255 or "\\" in filename or ".." in filename or "\x00" in filename
            or not re.fullmatch(r"(?:\d{4}-\d{2}-\d{2}/)?[^/]+\.wild", filename)):
        raise ValueError("无效的蓝图名称，格式应为 文件名.wild 或 YYYY-MM-DD/文件名.wild")
    return filename


def session_for_filename(filename: str) -> str | None:
    match = re.match(r"^(session_[^_]+)(?:_|\.)", PurePosixPath(filename).name)
    return match.group(1) if match else None


class BlueprintRepository:
    def get_metadata(self, filename: str) -> dict | None:
        validate_filename(filename)
        with database.engine.connect() as connection:
            statement = select(*SUMMARY_COLUMNS, blueprints.c.owner_id).where(
                blueprints.c.filename == filename
            )
            row = connection.execute(statement).mappings().first()
            return dict(row) if row else None

    def get(self, filename: str) -> dict | None:
        validate_filename(filename)
        with database.engine.connect() as conn:
            row = conn.execute(select(blueprints).where(blueprints.c.filename == filename)).mappings().first()
            return dict(row) if row else None

    def get_json_bytes(self, filename: str) -> bytes | None:
        validate_filename(filename)
        matches = blueprints.c.filename == filename
        with database.engine.connect() as conn:
            packed = func.compress(blueprints.c.blueprint_json, type_=LargeBinary)
            row = conn.execute(select(packed).where(matches)).first()
            if row is None:
                return None
            if row[0] is None:
                # 未编译压缩支持的 MySQL 会返回 NULL。
                text = conn.scalar(select(type_coerce(blueprints.c.blueprint_json, Text)).where(matches))
                return text.encode("utf-8") if text is not None else None
        # COMPRESS() 在 zlib 正文之前写入四字节的原始长度。
        return decompress(row[0][4:])

    def list(self, user_id: str | None) -> list[dict]:
        with database.engine.connect() as conn:
            rows = conn.execute(select(*SUMMARY_COLUMNS).where(visible_to(blueprints.c.owner_id, user_id))
                                .order_by(blueprints.c.updated_at.desc())).mappings()
            return [self.summary(dict(row)) for row in rows]

    @staticmethod
    def summary(row: dict) -> dict:
        return {column.key: row[column.key] for column in SUMMARY_COLUMNS}

    def for_session(self, session_id: str) -> dict | None:
        with database.engine.connect() as conn:
            row = conn.execute(latest_blueprint_query(blueprints, session_id, *SUMMARY_COLUMNS)).mappings().first()
            return self.summary(dict(row)) if row else None

    def for_sessions(self, session_ids: list[str]) -> dict[str, dict]:
        if not session_ids:
            return {}
        with database.engine.connect() as conn:
            rows = conn.execute(select(*SUMMARY_COLUMNS)
                .where(blueprints.c.session_id.in_(session_ids)).order_by(blueprints.c.updated_at.desc(), blueprints.c.filename)).mappings()
            result = {}
            for row in rows:
                result.setdefault(row["session_id"], self.summary(dict(row)))
            return result

    def save(self, filename: str, blueprint: dict, *, session_id: str | None = None,
             owner_id: str | None = None, timestamp: int | None = None,
             actor_id: str | None = None, operation_id: str | None = None,
             label: str = "保存蓝图", base_revision: int | None = None,
             verify_ai_edit: Callable[..., bool] | None = None, category_id: int | None = None) -> str:
        validate_filename(filename)
        session_id = session_id or session_for_filename(filename)
        now = timestamp if timestamp is not None else now_ms()
        geometry = blueprint.get("geometry") or {}
        value = dict(name=str((blueprint.get("meta") or {}).get("name") or PurePosixPath(filename).stem)[:255],
                     elements_count=len(geometry.get("elements") or []),
                     components_count=len(geometry.get("components") or []),
                     blueprint_json=blueprint, updated_at=now)
        with database.engine.begin() as conn:
            actor = lock_account(conn, actor_id) if actor_id else None
            draft_category = None
            if session_id:
                session = ensure_session(conn, session_id, owner_id)
                owner_id = session["owner_id"]
                draft_category = session["category_id"]
                assert_session_unlocked(conn, session_id)
            current = conn.execute(select(blueprints).where(
                blueprints.c.filename == filename).with_for_update()).mappings().first()
            current = dict(current) if current else None
            assert_row_unlocked(current)
            if actor:
                if not self._authorize_save(conn, actor, filename, blueprint, current, session_id,
                                            operation_id, label, base_revision, verify_ai_edit, category_id):
                    return filename
            if category_id is not None:
                validate_category(conn, category_id or None)
                value["category_id"] = category_id or None
            elif not current and session_id:
                previous = latest_blueprint(conn, session_id)
                value["category_id"] = previous.category_id if previous else draft_category
            if draft_category is not None:
                conn.execute(update(sessions).where(sessions.c.session_id == session_id).values(category_id=None))
            if current:
                conn.execute(update(blueprints).where(blueprints.c.filename == filename).values(**value))
            else:
                conn.execute(insert(blueprints).values(filename=filename, session_id=session_id,
                             owner_id=owner_id, created_at=now, **value))
        return filename

    @staticmethod
    def _authorize_save(conn, actor, filename, blueprint, current, session_id,
                        operation_id, label, base_revision, verify_ai_edit, category_id):
        payload_hash = fingerprint(blueprint if category_id is None else {"blueprint": blueprint, "category_id": category_id})
        if operation_id:
            previous = conn.execute(select(operation_receipts).where(
                operation_receipts.c.id == event_id(actor["id"], "blueprint.edit:" + operation_id))).mappings().first()
            if previous:
                if previous["resource"] != filename or previous["fingerprint"] != payload_hash:
                    raise OperationConflict("操作标识已用于其他内容，请刷新蓝图后重试")
                return False
        before = current["blueprint_json"] if current else {}
        changed = content_fingerprint(before) != content_fingerprint(blueprint)
        if changed and current and base_revision is not None:
            revision = (before.get("editor") or {}).get("revision", 1)
            if revision != base_revision:
                raise OperationConflict("蓝图已被其他操作更新，请重新加载后再修改")
        ai_edit = changed and verify_ai_edit is not None and verify_ai_edit(
            conn, actor, session_id, operation_id, before, blueprint,
        )
        if changed and not ai_edit:
            charge_usage(conn, actor, "operations")
        details = {"label": label[:200], "fingerprint": payload_hash,
                   "charged": changed and not ai_edit, "source": "ai" if ai_edit else "user",
                   **describe_changes(before, blueprint)}
        action = "blueprint.edit" if changed else "blueprint.save"
        if ai_edit:
            action = "blueprint.ai_apply"
        append_audit(conn, actor, action,
                     resource=filename, session_id=session_id, details=details,
                     key="blueprint.edit:" + operation_id if operation_id else None)
        return True

    def manage_batch(self, actor_id: str, filenames: list[str], *, remove: bool,
                     category_id: int | None = None) -> int:
        names = sorted(set(filenames))
        try:
            for name in names:
                validate_filename(name)
        except ValueError as exc:
            raise ApplicationError("invalid_input", str(exc)) from exc
        target = blueprints.c.filename.in_(names)
        with database.engine.begin() as conn:
            actor = lock_account(conn, actor_id)
            if actor["identity"] != 2:
                raise ApplicationError("forbidden", "此操作需要管理员权限")
            if not remove:
                # 与保存、工作台改类使用相同的会话锁顺序。
                session_ids = conn.scalars(select(blueprints.c.session_id)
                    .where(target, blueprints.c.session_id.is_not(None)).distinct()
                    .order_by(blueprints.c.session_id)).all()
                if session_ids:
                    conn.execute(
                        select(sessions.c.session_id)
                        .where(sessions.c.session_id.in_(session_ids))
                        .order_by(sessions.c.session_id)
                        .with_for_update()
                    ).all()
                validate_category(conn, category_id)
            rows = conn.execute(select(blueprints.c.filename, blueprints.c.locked, blueprints.c.session_id)
                .where(target).order_by(blueprints.c.filename).with_for_update()).mappings().all()
            found = {row["filename"] for row in rows}
            for name in names:
                if name not in found:
                    raise ApplicationError("not_found", f"蓝图不存在：{name}")
            for row in rows:
                if row["locked"]:
                    raise BlueprintLocked(f"蓝图已锁定：{row['filename']}")
            if remove:
                conn.execute(delete(blueprints).where(target))
            else:
                conn.execute(update(blueprints).where(target).values(category_id=category_id))
            for row in rows:
                append_audit(conn, actor, "blueprint.delete" if remove else "blueprint.category",
                             resource=row["filename"], session_id=row["session_id"],
                             details={} if remove else {"category_id": category_id})
            return len(rows)


blueprint_repository = BlueprintRepository()
