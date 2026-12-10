from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, insert
from sqlalchemy.pool import StaticPool

from app.api.exception_handlers import application_error_response
from app.api.http.sessions import router
from app.application.errors import ApplicationError
from app.infrastructure.persistence.database import database
from app.infrastructure.persistence.schema import blueprints, building_categories, metadata, sessions, users


def populate(engine):
    metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(insert(users).values(
            id="account", email="pagination@example.test", username="Pagination", password_hash="fixture", created_at=1,
        ))
        conn.execute(insert(building_categories), [{"id": 1, "name": "居住"}, {"id": 2, "name": "公共"}])
        for session_id, owner, created, updated, name, category in [
            ("session_a", None, 5, 5, "自定义%名称", None),
            ("session_b", None, 5, 5, "新建筑", 2),
            ("session_c", None, 5, 9, "未命名建筑", None),
            ("session_old", None, 3, 20, "旧草稿", 1),
            ("session_private", "account", 6, 30, "私有草稿", None),
        ]:
            conn.execute(insert(sessions).values(
                session_id=session_id, owner_id=owner, created_at=created, updated_at=updated,
                metadata_json={"name": name}, category_id=category,
            ))
        for session_id, filename, updated, name, category in [
            ("session_a", "a.wild", 1, "被覆盖的名", 2),
            ("session_b", "b_old.wild", 1, "已过时的蓝图", 2),
            ("session_b", "b_first.wild", 2, "新中式院落：设计说明", None),
            ("session_b", "b_second.wild", 2, "同时间的另一份", 2),
            ("session_c", "c.wild", 2, "山水别墅", 1),
        ]:
            conn.execute(insert(blueprints).values(
                session_id=session_id, filename=filename, created_at=1, updated_at=updated, name=name,
                category_id=category, elements_count=1, components_count=0, blueprint_json={"geometry": {}},
            ))


@pytest.fixture
def client(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    populate(engine)
    monkeypatch.setattr(database, "_engine", engine)
    app = FastAPI()
    app.include_router(router)
    app.add_exception_handler(ApplicationError, lambda request, exc: application_error_response(exc))

    @app.middleware("http")
    async def set_user(request, call_next):
        request.state.user = {"id": "account"} if request.headers.get("X-Test-Account") else None
        return await call_next(request)

    with TestClient(app) as test_client:
        yield test_client
    engine.dispose()


def ids(page):
    return [item["session_id"] for item in page["items"]]


def test_cursor_visibility_and_resume(client):
    first = client.get("/api/sessions", params={"limit": 2, "resume": "session_c"}).json()
    assert ids(first) == ["session_a", "session_b"]
    assert first["resume_session"]["session_id"] == "session_c"
    assert "message_count" not in first["items"][0]
    assert "turn_count" not in first["items"][0]
    second = client.get("/api/sessions", params={"limit": 2, "cursor": first["next_cursor"]}).json()
    assert ids(second) == ["session_c", "session_old"]
    assert second["next_cursor"] is None

    public = client.get("/api/sessions", params={"limit": 1, "resume": "session_private"}).json()
    assert public["resume_session"]["session_id"] == "session_old"
    shared = client.get("/api/sessions?limit=1&resume=", headers={"X-Test-Account": "1"}).json()
    assert ids(shared) == ["session_private"]
    assert shared["resume_session"]["session_id"] == "session_private"


def test_filters_use_the_latest_blueprint_and_apply_before_limit(client):
    result = client.get("/api/sessions", params={"limit": 1, "category_id": 1}).json()
    assert ids(result) == ["session_c"]
    assert result["next_cursor"]
    unclassified = client.get("/api/sessions?category_id=0").json()
    assert ids(unclassified) == ["session_b"]
    assert unclassified["items"][0]["filename"] == "b_first.wild"
    assert unclassified["items"][0]["name"] == "新中式院落"
    for query, expected in [
        ("新中式院落", ["session_b"]), ("已过时", []), ("被覆盖", []),
        ("SESSION_C", ["session_c"]), ("%", ["session_a"]), ("_", [
            "session_a", "session_b", "session_c", "session_old",
        ]),
    ]:
        page = client.get("/api/sessions", params={"search": query}).json()
        assert ids(page) == expected


def test_invalid_cursor_limit_and_legacy_array(client):
    assert client.get("/api/sessions?cursor=broken").status_code == 400
    assert client.get("/api/sessions?cursor=9223372036854775808:session_a").status_code == 400
    assert client.get("/api/sessions?limit=101").status_code == 422
    legacy = client.get("/api/sessions").json()
    assert isinstance(legacy, list)
    assert legacy[0]["session_id"] == "session_old"
    assert legacy[0]["message_count"] == 0
