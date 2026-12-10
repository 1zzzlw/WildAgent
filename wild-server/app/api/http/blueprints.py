"""蓝图 REST API，保持原有 .wild URL，数据统一由 MySQL 仓储持久化。"""

import gzip
from hashlib import sha256
from time import perf_counter
from urllib.parse import unquote

from fastapi import APIRouter, Body, Header, Request
from fastapi.responses import JSONResponse, Response
import app.application.blueprints as use_cases

router = APIRouter(prefix="/api/scenes", tags=["scenes"])

NO_CACHE = {"Cache-Control": "no-store, max-age=0"}
MIN_COMPRESSED_BYTES = 4096


def _accepts_gzip(header: str) -> bool:
    weights = {}
    for entry in header.lower().split(","):
        encoding, _, options = entry.partition(";")
        encoding = encoding.strip()
        if encoding not in {"gzip", "*"}:
            continue
        key, _, value = options.partition("=")
        if key.strip() != "q":
            weights[encoding] = 1.0
        else:
            try:
                weights[encoding] = float(value)
            except ValueError:
                weights[encoding] = 0.0
    return 0 < weights.get("gzip", weights.get("*", 0.0)) <= 1


@router.get("")
def list_scenes(request: Request):
    result = use_cases.list_scenes(getattr(request.state, "user", None))
    return JSONResponse(result, headers=NO_CACHE)


@router.get("/{filename:path}")
def get_scene(filename: str, request: Request):
    start = perf_counter()
    body = use_cases.get_scene_json(filename)
    timings = [f"wild-db;dur={(perf_counter() - start) * 1000:.2f}"]
    etag = '"' + sha256(body).hexdigest() + '"'
    headers = {"Cache-Control": "private, no-cache", "ETag": "W/" + etag, "Vary": "Accept-Encoding"}
    candidates = request.headers.get("if-none-match", "").split(",")
    for candidate in candidates:
        candidate = candidate.strip().removeprefix("W/")
        if candidate == etag or candidate == "*":
            headers["Server-Timing"] = ", ".join(timings)
            return Response(status_code=304, headers=headers)
    if len(body) >= MIN_COMPRESSED_BYTES and _accepts_gzip(request.headers.get("accept-encoding", "")):
        start = perf_counter()
        compressed = gzip.compress(body, compresslevel=3, mtime=0)
        timings.append(f"wild-gzip;dur={(perf_counter() - start) * 1000:.2f}")
        if len(compressed) < len(body):
            body = compressed
            headers["Content-Encoding"] = "gzip"
    headers["Server-Timing"] = ", ".join(timings)
    return Response(body, media_type="application/json", headers=headers)


@router.put("/{filename:path}")
def update_scene(filename: str, request: Request, blueprint: dict=Body(...),
                 x_operation_id: str | None = Header(default=None, max_length=128, pattern=r"^[A-Za-z0-9_-]+$"),
                 x_operation_label: str = Header(default="", max_length=2400),
                 x_base_revision: int | None = Header(default=None, ge=0),
                 x_building_category: int | None = Header(default=None, ge=0, le=2147483647)):
    result = use_cases.update_scene(filename, getattr(request.state, "user", None), blueprint,
                                    operation_id=x_operation_id,
                                    label=unquote(x_operation_label)[:200] or "保存蓝图",
                                    base_revision=x_base_revision,
                                    category_id=x_building_category,
                                    verify_ai_edit=getattr(request.app.state, "verify_ai_edit", None))
    return result


@router.delete("/{filename:path}")
def delete_scene(filename: str, request: Request):
    result = use_cases.delete_scene(filename, getattr(request.state, "user", None))
    return result

