import asyncio
from urllib.parse import quote
from zlib import compress

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, insert
from sqlalchemy.pool import StaticPool

from app.api import middleware
from app.api.exception_handlers import install_exception_handlers
from app.api.http.blueprints import router
from app.infrastructure.persistence.database import database
from app.infrastructure.persistence.schema import blueprints, metadata, sessions, users


FILENAME = "2026-12-09/session_private_测试场景.wild"
PATH = "/api/scenes/" + quote(FILENAME)
BLUEPRINT = {
    "meta": {"name": "测试场景"},
    "geometry": {
        "elements": [{"id": f"block-{index}", "type": "primitive", "shape": "box"} for index in range(1800)],
    },
}


@pytest.fixture
def download_api(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def register_mysql_compress(connection, _):
        def pack(text):
            body = text.encode("utf-8")
            return len(body).to_bytes(4, "little") + compress(body)

        connection.create_function("compress", 1, pack)

    metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(insert(users).values(
            id="reader", email="reader@example.test", username="Reader", password_hash="fixture", created_at=1,
        ))
        conn.execute(insert(sessions).values(
            session_id="session_private", owner_id="reader", metadata_json={}, created_at=1, updated_at=1,
        ))
        conn.execute(insert(blueprints).values(
            filename=FILENAME, session_id="session_private", owner_id="reader", name="测试场景",
            elements_count=1800, components_count=0, blueprint_json=BLUEPRINT, created_at=1, updated_at=1,
        ))
    monkeypatch.setattr(database, "_engine", engine)
    monkeypatch.setattr(middleware, "current_user", lambda request: (
        {"id": "reader", "role": "editor"} if request.headers.get("X-Test-Account") else None
    ))
    audit = []
    queries = []
    monkeypatch.setattr(middleware, "record_activity", lambda *args, **kwargs: audit.append((args, kwargs)))

    @event.listens_for(engine, "before_cursor_execute")
    def capture(conn, cursor, statement, parameters, context, executemany):
        queries.append(statement)

    app = FastAPI()
    install_exception_handlers(app)
    app.middleware("http")(middleware.enforce_write_access)
    app.include_router(router)
    yield app, queries, audit
    engine.dispose()


def test_download_compression_cache_and_visibility(download_api):
    app, queries, audit = download_api
    assert TestClient(app).get(PATH).status_code == 404
    assert not audit
    with TestClient(app, headers={"X-Test-Account": "1"}) as client:
        queries.clear()
        compressed = client.get(PATH, headers={"Accept-Encoding": "gzip"})
        assert compressed.status_code == 200
        assert compressed.json() == BLUEPRINT
        assert compressed.headers["content-encoding"] == "gzip"
        assert int(compressed.headers["content-length"]) < len(compressed.content)
        assert compressed.headers["vary"] == "Accept-Encoding"
        assert len(queries) == 1 and "compress(blueprints.blueprint_json)" in queries[0]

        plain = client.get(PATH, headers={"Accept-Encoding": "*;q=1, gzip;q=0"})
        assert plain.json() == BLUEPRINT
        assert "content-encoding" not in plain.headers
        assert plain.headers["etag"] == compressed.headers["etag"]
        same = client.get(PATH, headers={
            "If-None-Match": compressed.headers["etag"], "Accept-Encoding": "gzip",
        })
        assert same.status_code == 304
        assert not same.content and "content-encoding" not in same.headers
        assert client.get(PATH, headers={"X-Test-Account": "", "If-None-Match": "*"}).status_code == 404


def test_download_when_database_compression_is_unavailable(download_api):
    app, queries, _ = download_api
    with database.engine.connect() as conn:
        conn.connection.driver_connection.create_function("compress", 1, lambda _: None)
    response = TestClient(app).get(PATH, headers={"X-Test-Account": "1"})
    assert response.json() == BLUEPRINT
    assert len(queries) == 2


def test_audit_runs_after_response_body(download_api, monkeypatch):
    app, _, _ = download_api
    messages = []

    def record(user_id, action, **kwargs):
        assert messages[-1]["type"] == "http.response.body"
        assert not messages[-1].get("more_body", False)
        assert (user_id, action, kwargs["resource"]) == ("reader", "blueprint.view", FILENAME)
        messages.append({"type": "audit.saved"})

    monkeypatch.setattr(middleware, "record_activity", record)

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)

    asyncio.run(app({
        "type": "http", "method": "GET", "scheme": "http", "http_version": "1.1",
        "path": "/api/scenes/" + FILENAME, "query_string": b"",
        "headers": [(b"x-test-account", b"1")], "server": ("localhost", 80),
    }, receive, send))
    assert messages[-1]["type"] == "audit.saved"
