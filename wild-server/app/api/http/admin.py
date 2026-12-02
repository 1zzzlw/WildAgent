"""管理员后台 API；每个接口都显式校验管理员身份。"""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.concurrency import run_in_threadpool

from app.application import administration as use_cases
from app.application.access import require_admin
from app.infrastructure.persistence.repositories import administration as repository
from app.infrastructure.persistence.repositories import building_categories
from app.infrastructure.persistence.repositories.blueprints import blueprint_repository

router = APIRouter(prefix="/api/admin", tags=["管理后台"])
categories_router = APIRouter(prefix="/api/building-categories", tags=["建筑分类"])


def administrator(request: Request) -> dict:
    return require_admin(getattr(request.state, "user", None))


class UserUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity: Literal[1, 2] | None = None
    status: Literal["active", "blocked"] | None = None
    operations_remaining: int | None = Field(default=None, ge=0, le=1000000000)
    ai_remaining: int | None = Field(default=None, ge=0, le=1000000000)
    operations_daily_limit: int | None = Field(default=None, ge=0, le=1000000000)
    ai_daily_limit: int | None = Field(default=None, ge=0, le=1000000000)

    @model_validator(mode="after")
    def reject_null(self):
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError("管理字段不能设置为 null")
        return self


class BlueprintLock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    locked: bool


class BlueprintSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    filenames: list[str] = Field(min_length=1, max_length=100)


class BlueprintClassification(BlueprintSelection):
    category_id: int | None = Field(ge=1, le=2147483647, strict=True)


class BuildingCategoryName(BaseModel):
    name: str = Field(min_length=1, max_length=48)


@categories_router.get("")
def category_list():
    return building_categories.list_categories()


@router.post("/building-categories")
def create_category(body: BuildingCategoryName, user: dict = Depends(administrator)):
    return building_categories.save_category(body.name)


@router.patch("/building-categories/{category_id}")
def rename_category(
    body: BuildingCategoryName, category_id: int = Path(ge=1, le=2147483647),
    user: dict = Depends(administrator),
):
    return building_categories.save_category(body.name, category_id)


@router.delete("/building-categories/{category_id}", status_code=204)
def delete_category(
    category_id: int = Path(ge=1, le=2147483647), user: dict = Depends(administrator),
):
    building_categories.delete_category(category_id)


@router.get("/stats")
def stats(user: dict = Depends(administrator)):
    return repository.statistics()


@router.get("/users")
def users(
    user: dict = Depends(administrator),
    query: str = Query(default="", max_length=128),
    status: Literal["active", "blocked"] | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    return use_cases.list_users(
        user, query=query, status=status, page=page, page_size=page_size
    )


@router.patch("/users/{user_id}")
async def update_user(
    user_id: str, body: UserUpdate, request: Request, user: dict = Depends(administrator)
):
    result = await run_in_threadpool(
        use_cases.update_user, user, user_id, body.model_dump(exclude_unset=True)
    )
    stop_jobs = getattr(request.app.state, "stop_account_jobs", None)
    if result["status"] == "blocked" and stop_jobs is not None:
        await stop_jobs(user_id)
    return result


@router.delete("/users/{user_id}")
async def delete_user(user_id: str, request: Request, user: dict = Depends(administrator)):
    result = await run_in_threadpool(use_cases.delete_user, user, user_id)
    stop_jobs = getattr(request.app.state, "stop_account_jobs", None)
    if stop_jobs is not None:
        await stop_jobs(user_id)
    return result


@router.get("/logs")
def logs(
    user: dict = Depends(administrator),
    user_id: str | None = Query(default=None, max_length=36),
    action: str | None = Query(default=None, max_length=64),
    query: str = Query(default="", max_length=128),
    since: int | None = Query(default=None, ge=0),
    until: int | None = Query(default=None, ge=0),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    include_details: bool = True,
):
    return repository.list_activity(
        user_id,
        action,
        query,
        since,
        until,
        page,
        page_size,
        include_details=include_details,
    )


@router.get("/logs/{log_id}")
def log_details(
    log_id: str = Path(min_length=1, max_length=64),
    user: dict = Depends(administrator),
):
    record = repository.get_activity(log_id)
    if record is None:
        raise HTTPException(status_code=404, detail="找不到对应的操作记录")
    return record


@router.delete("/logs/{log_id}", status_code=204)
def remove_log(log_id: str = Path(min_length=1, max_length=64), user: dict = Depends(administrator)):
    if not repository.delete_activity(log_id):
        raise HTTPException(status_code=404, detail="找不到对应的操作记录")


@router.delete("/logs")
def clear_logs(user: dict = Depends(administrator)):
    return {"deleted": repository.delete_activity()}


@router.get("/blueprints")
def blueprints(
    user: dict = Depends(administrator),
    query: str = Query(default="", max_length=128),
    locked: bool | None = None,
    category_id: int | None = Query(default=None, ge=0, le=2147483647),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    return use_cases.list_blueprints(
        user, query=query, locked=locked, page=page, page_size=page_size, category_id=category_id
    )


@router.post("/blueprints/classify")
def classify_blueprints(body: BlueprintClassification, user: dict = Depends(administrator)):
    return {"updated": blueprint_repository.manage_batch(user["id"], body.filenames, remove=False, category_id=body.category_id)}


@router.post("/blueprints/delete")
def delete_blueprints(body: BlueprintSelection, user: dict = Depends(administrator)):
    return {"deleted": blueprint_repository.manage_batch(user["id"], body.filenames, remove=True)}


@router.get("/blueprints/{filename:path}/metrics")
def blueprint_metrics(filename: str, user: dict = Depends(administrator)):
    return use_cases.get_blueprint_metrics(user, filename)


@router.patch("/blueprints/{filename:path}")
def lock_blueprint(
    filename: str, body: BlueprintLock, user: dict = Depends(administrator)
):
    return use_cases.set_blueprint_lock(user, filename, body.locked)
