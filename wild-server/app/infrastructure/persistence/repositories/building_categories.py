"""建筑标签及会话分类的数据库操作。"""

from sqlalchemy import delete, insert, select, update
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from app.application.errors import ApplicationError
from app.infrastructure.persistence.database import database
from app.infrastructure.persistence.schema import blueprints, building_categories, sessions


def list_categories() -> list[dict]:
    with database.engine.connect() as conn:
        rows = conn.execute(select(building_categories).order_by(building_categories.c.id)).mappings()
        return [dict(row) for row in rows]


def validate_category(conn: Connection, category_id: int | None) -> None:
    if category_id is not None:
        category = conn.execute(
            select(building_categories.c.id).where(building_categories.c.id == category_id).with_for_update(read=True)
        ).scalar_one_or_none()
        if category is None:
            raise ApplicationError("invalid_input", "该建筑标签已不存在，请重新选择")


def latest_blueprint_query(blueprint_table, session_id, *columns):
    return select(*columns).where(blueprint_table.c.session_id == session_id).order_by(
        blueprint_table.c.updated_at.desc(), blueprint_table.c.filename
    ).limit(1)


def latest_blueprint(conn: Connection, session_id: str):
    return conn.execute(latest_blueprint_query(
        blueprints, session_id, blueprints.c.filename, blueprints.c.category_id
    )).first()


def set_session_category(conn: Connection, session_id: str, category_id: int | None) -> None:
    validate_category(conn, category_id)
    current = latest_blueprint(conn, session_id)
    if current:
        conn.execute(update(blueprints).where(blueprints.c.filename == current.filename).values(category_id=category_id))
    else:
        conn.execute(update(sessions).where(sessions.c.session_id == session_id).values(category_id=category_id))


def save_category(name: str, category_id: int | None = None) -> dict:
    name = name.strip()
    if not name or name in {"全部", "未分类"}:
        raise ApplicationError("invalid_input", "请输入标签名称，全部和未分类为系统选项")
    try:
        with database.engine.begin() as conn:
            if category_id is None:
                result = conn.execute(insert(building_categories).values(name=name))
                category_id = result.inserted_primary_key[0]
            else:
                result = conn.execute(
                    update(building_categories).where(building_categories.c.id == category_id).values(name=name)
                )
                if not result.rowcount:
                    raise ApplicationError("not_found", "建筑标签不存在")
    except IntegrityError as exc:
        raise ApplicationError("conflict", "已存在同名建筑标签") from exc
    return {"id": category_id, "name": name}


def delete_category(category_id: int) -> None:
    try:
        with database.engine.begin() as conn:
            in_use = conn.execute(select(sessions.c.session_id).where(
                sessions.c.category_id == category_id,
            ).limit(1)).first()
            if in_use:
                raise ApplicationError("conflict", "该标签仍有关联会话，请先调整这些会话的分类")
            result = conn.execute(delete(building_categories).where(building_categories.c.id == category_id))
            if not result.rowcount:
                raise ApplicationError("not_found", "建筑标签不存在")
    except IntegrityError as exc:
        raise ApplicationError("conflict", "该标签仍有关联蓝图或会话，请先调整分类") from exc
