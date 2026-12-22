import asyncio
import json
import os
import sqlite3
from collections import Counter
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime
from pathlib import Path
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import ROOT, collaboration, recognition_jobs
from .billing import MEMBER_LENGTH_ERROR, Part, People, Pricing, Project, allocate, calculate, member_name_too_long, quantity_value
from .recognition_api import request_guard, router as recognition_router
from .sample import example_project, restore_demo_group_names

DATABASE = Path(os.environ.get("BILL_DB", ROOT / "data" / "bills.sqlite3"))
STATIC_DIR = ROOT / "frontend" / "dist"


@contextmanager
def db():
    connection = sqlite3.connect(DATABASE, timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def insert_project(connection, project, summary, updated, demo=False):
    identity = uuid4().hex
    connection.execute(
        "INSERT INTO projects(id, document, updated, total, demo) VALUES (?,?,?,?,?)",
        (identity, project.model_dump_json(), updated.isoformat(), summary["total"], demo),
    )
    return identity


@asynccontextmanager
async def lifespan(app):
    collaboration.rooms.clear()
    DATABASE.parent.mkdir(exist_ok=True, parents=True)
    with db() as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS projects(
                id TEXT PRIMARY KEY, document TEXT NOT NULL, updated TEXT NOT NULL,
                total INTEGER NOT NULL, version INTEGER DEFAULT 1, demo INTEGER DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS roster(
                id INTEGER PRIMARY KEY, members TEXT NOT NULL, version INTEGER DEFAULT 1
            );
        """)
        recognition_jobs.initialize(connection)
        initial = connection.execute("INSERT OR IGNORE INTO roster(id, members) VALUES(1, '[]')")
        if initial.rowcount and not os.getenv("BILL_NO_EXAMPLES"):
            project = example_project()
            insert_project(connection, project, calculate(project), datetime.now().astimezone(), demo=True)
    app.state.jobs = recognition_jobs.RecognitionJobs(db)
    try:
        yield
    finally:
        await app.state.jobs.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.middleware("http")(request_guard)
app.include_router(recognition_router)
app.include_router(recognition_jobs.router)


@app.exception_handler(ValueError)
async def invalid_value(request, error):
    return JSONResponse({"detail": str(error)}, status_code=422)


@app.exception_handler(RequestValidationError)
async def invalid_form(request, error):
    issue = error.errors()[0]
    message = str(issue.get("ctx", {}).get("error", ""))
    if issue["type"] == "string_too_long" and "members" in issue["loc"]:
        message = MEMBER_LENGTH_ERROR
    if not message:
        message = "请检查姓名、条目和份数；每张账单最多 32 人、2000 个条目"
    return JSONResponse({"detail": message}, status_code=422)


def check_version(result):
    if not result.rowcount:
        raise HTTPException(409, "数据已在其他窗口更改或删除，请刷新后重试")


def check_new_names(connection, members: list[str], identity: str | None = None):
    oversized = {name for name in members if member_name_too_long(name)}
    if not oversized:
        return
    roster = connection.execute("SELECT members FROM roster WHERE id=1").fetchone()
    oversized.difference_update(json.loads(roster["members"]))
    if oversized and identity:
        row = connection.execute("SELECT json_extract(document, '$.members') FROM projects WHERE id=?", (identity,)).fetchone()
        if row:
            oversized.difference_update(json.loads(row[0]))
    if oversized:
        raise ValueError(MEMBER_LENGTH_ERROR)


def fractional_splits(project: Project):
    splits = Counter()
    for item in project.items:
        if len(item.parts) > 1:
            sizes = tuple(quantity_value(part.quantity) for part in item.parts)
            if any(size != int(size) for size in sizes):
                splits[sizes] += 1
    return splits


@app.get("/api/home")
def home():
    with db() as connection:
        roster = connection.execute("SELECT * FROM roster WHERE id=1").fetchone()
        projects = []
        for row in connection.execute("""
            SELECT id, version, total, updated, demo,
                   json_extract(document, '$.title') AS title,
                   json_extract(document, '$.members') AS members,
                   json_extract(document, '$.settled') AS settled,
                   json_array_length(document, '$.items') AS count
            FROM projects ORDER BY demo, updated DESC
        """):
            projects.append({**dict(row), "members": json.loads(row["members"]),
                             "settled": bool(row["settled"]), "demo": bool(row["demo"])})
        return {"projects": projects, "members": json.loads(roster["members"]), "version": roster["version"]}


@app.get("/api/recognitions/active")
def active_jobs():
    with db() as connection:
        rows = connection.execute(f"SELECT project FROM recognition_jobs WHERE {recognition_jobs.ACTIVE}")
        return {"projects": [row["project"] for row in rows]}


@app.put("/api/members")
def save_members(people: People, version: int):
    with db() as connection:
        check_new_names(connection, people.members)
        check_version(connection.execute(
            "UPDATE roster SET members=?, version=version+1 WHERE id=1 AND version=?",
            (json.dumps(people.members, ensure_ascii=False), version),
        ))
    return {"members": people.members, "version": version + 1}


@app.post("/api/price")
def price(pricing: Pricing):
    return {"amount": pricing.amount()}


@app.post("/api/allocate")
def preview_allocation(part: Part, members: list[str], cents: int):
    return allocate(part, cents, members)


@app.post("/api/projects")
def create(project: Project):
    summary = calculate(project)
    if fractional_splits(project):
        raise ValueError("只能按整数件拆分")
    with db() as connection:
        check_new_names(connection, project.members)
        identity = insert_project(connection, project, summary, datetime.now().astimezone())
    return {"id": identity}


@app.get("/api/projects/{identity}/version")
def project_version(identity: str):
    with db() as connection:
        row = connection.execute("SELECT id, version, updated FROM projects WHERE id=?", (identity,)).fetchone()
    if not row:
        raise HTTPException(404, "账单不存在或已被删除")
    return dict(row)


@app.get("/api/projects/{identity}")
def read(identity: str):
    with db() as connection:
        row = connection.execute("SELECT * FROM projects WHERE id=?", (identity,)).fetchone()
    if not row:
        raise HTTPException(404, "账单不存在或已被删除")
    project = Project.model_validate_json(row["document"])
    if row["demo"] or (project.title == "海边露营计划" and '"uid":' not in row["document"]):
        restore_demo_group_names(project)
    return {"id": identity, "version": row["version"], "updated": row["updated"],
            "project": project, "result": calculate(project)}


def open_room(identity: str, client: str):
    with collaboration.lock:
        collaboration.expire()
        room = collaboration.rooms.get(identity)
        if not room:
            bill = read(identity)
            room = collaboration.Room(bill['version'], bill['project'], bill['updated'])
            collaboration.rooms[identity] = room
        room.clients[client] = monotonic()
        return room


def active_room(identity: str, client: str):
    room = collaboration.rooms.get(identity)
    if not room or client not in room.clients:
        raise HTTPException(409, "请重新连接共享草稿")
    room.clients[client] = monotonic()
    return room


@app.get("/api/projects/{identity}/draft")
async def shared_draft(identity: str, request: Request, client: str = Query(min_length=1, max_length=64),
                       version: int = 0, since: str = ""):
    if since:
        with collaboration.lock:
            room = active_room(identity, client)
    else:
        room = await run_in_threadpool(open_room, identity, client)
    for attempt in range(60):
        if since != room.revision or collaboration.rooms.get(identity) is not room:
            break
        if attempt % 5 == 0 and await request.is_disconnected():
            return {"unchanged": True}
        await asyncio.sleep(0.18)
    with collaboration.lock:
        room = active_room(identity, client)
        return room.snapshot(version) if since != room.revision else {"unchanged": True}


@app.put("/api/projects/{identity}/draft")
def publish(identity: str, client: str, version: int, edits: list[collaboration.Edit]):
    with collaboration.lock:
        room = active_room(identity, client)
        room.publish(edits)
        return room.snapshot(version)


@app.delete("/api/projects/{identity}/draft")
def disconnect(identity: str, client: str):
    with collaboration.lock:
        room = collaboration.rooms.get(identity)
        if room:
            room.clients.pop(client, None)
            collaboration.expire()
    return {"closed": True}


@app.post("/api/projects/{identity}/draft/save")
def commit_draft(identity: str, client: str, entry: collaboration.Edit | None = None):
    with collaboration.lock:
        room = active_room(identity, client)
        stamps = room.stamps.copy()
        project = collaboration.merge(room.current, entry, stamps, room.renamed.copy()) if entry else room.current
        if project == room.saved:
            return read(identity)
        saved = write_project(identity, project, room.version)
        room.saved = room.current = project
        room.stamps = stamps
        room.version = saved['version']
        room.updated = saved['updated']
        room.revision = uuid4().hex
        return saved


@app.put("/api/projects/{identity}")
def update(identity: str, project: Project, version: int):
    with collaboration.lock:
        collaboration.expire()
        room = collaboration.rooms.get(identity)
        if room and room.current != room.saved:
            original = {item.uid: item for item in room.saved.items}
            changed = any(original.get(item.uid, item) != item for item in project.items)
            if changed or project.title != room.saved.title or not original.keys() <= {item.uid for item in project.items}:
                raise HTTPException(409, "账单有未保存的协作修改，请先保存共享草稿")
            extra = [item for item in project.items if item.uid not in original]
            people = [person for person in project.members if person not in room.saved.members]
            receipts = [name for name in project.receipts if name not in room.saved.receipts]
            combined = Project(title=room.current.title, items=[*room.current.items, *extra],
                               members=list(dict.fromkeys([*room.current.members, *people])),
                               receipts=list(dict.fromkeys([*room.current.receipts, *receipts])))
            calculate(combined)
        else:
            combined = project
        saved = write_project(identity, project, version)
        if room:
            room.saved, room.current = project, combined
            room.version, room.updated = saved['version'], saved['updated']
            room.revision = uuid4().hex
        return saved


def write_project(identity: str, project: Project, version: int):
    result = calculate(project)
    now = datetime.now().astimezone().isoformat()
    with db() as connection:
        check_new_names(connection, project.members, identity)
        splits = fractional_splits(project)
        if splits:
            previous = connection.execute("SELECT document FROM projects WHERE id=?", (identity,)).fetchone()
            if previous and splits - fractional_splits(Project.model_validate_json(previous[0])):
                raise ValueError("只能按整数件拆分")
        check_version(connection.execute("""
            UPDATE projects SET document=?, total=?, updated=?, version=version+1, demo=0
            WHERE id=? AND version=?
        """, (project.model_dump_json(), result["total"], now, identity, version)))
    return {"id": identity, "version": version + 1, "updated": now, "project": project, "result": result}


@app.delete("/api/projects/{identity}")
def remove(identity: str, version: int):
    with collaboration.lock, db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        recognition_jobs.check_idle(connection, identity)
        check_version(connection.execute("DELETE FROM projects WHERE id=? AND version=?", (identity, version)))
        collaboration.rooms.pop(identity, None)
    return {"deleted": identity}


@app.delete("/api/examples")
def clear_examples():
    with collaboration.lock, db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        examples = connection.execute("SELECT id FROM projects WHERE demo=1").fetchall()
        for row in examples:
            recognition_jobs.check_idle(connection, row["id"])
        connection.execute("DELETE FROM projects WHERE demo=1")
        for row in examples:
            collaboration.rooms.pop(row["id"], None)
    return {"deleted": True}


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True, check_dir=False))
