import asyncio
import json
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing
from datetime import datetime
from io import BytesIO
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from PIL import Image
from starlette.concurrency import run_in_threadpool

from .prepare_images import PreparedImage, prepare_image, white_background
from .receipt_stream import MAX_ITEMS, receipt_events
from .recognition import config_path, validate_row
from .recognition_api import slots, verified_images

Images = list[PreparedImage]
StreamSource = Callable[[Images], AsyncIterator[dict]]
router = APIRouter(prefix="/api/projects/{identity}/recognitions")
ACTIVE = "status IN ('waiting','streaming')"
GROUPS = ("items", "uncertain", "skipped")


def encode(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def initialize(connection):
    connection.executescript(f"""
        CREATE TABLE IF NOT EXISTS recognition_jobs(
            id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            created TEXT NOT NULL, imageCount INTEGER NOT NULL, status TEXT NOT NULL,
            original TEXT, review TEXT, version INTEGER NOT NULL DEFAULT 0,
            count INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0,
            total INTEGER NOT NULL DEFAULT 0, error TEXT, metrics TEXT
        );
        CREATE TABLE IF NOT EXISTS recognition_thumbnails(
            job TEXT NOT NULL REFERENCES recognition_jobs(id) ON DELETE CASCADE,
            position INTEGER NOT NULL, thumbnail BLOB NOT NULL, PRIMARY KEY(job, position)
        );
        CREATE TABLE IF NOT EXISTS recognition_previews(
            job TEXT NOT NULL, position INTEGER NOT NULL, preview BLOB NOT NULL, model_mime TEXT,
            PRIMARY KEY(job, position),
            FOREIGN KEY(job, position) REFERENCES recognition_thumbnails(job, position) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS recognition_history ON recognition_jobs(project, created DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS recognition_active ON recognition_jobs(project) WHERE {ACTIVE};
        UPDATE recognition_jobs SET status='failed', error='服务重启，识别已中断，请重新选择图片。' WHERE {ACTIVE};
    """)
    if not any(row[1] == "model_mime" for row in connection.execute("PRAGMA table_info(recognition_previews)")):
        connection.execute("ALTER TABLE recognition_previews ADD COLUMN model_mime TEXT")


def check_idle(connection, identity: str):
    if connection.execute(f"SELECT 1 FROM recognition_jobs WHERE project=? AND {ACTIVE}", (identity,)).fetchone():
        raise HTTPException(409, "账单正在识别，请在识别结束后操作。")


def thumbnail(content: bytes) -> bytes:
    with Image.open(BytesIO(content), formats=("JPEG", "PNG", "WEBP")) as image:
        image.thumbnail((256, 256), Image.Resampling.LANCZOS)
        buffer = BytesIO()
        white_background(image).save(buffer, "JPEG", quality=82, optimize=True)
        return buffer.getvalue()


def totals(result: dict) -> tuple[int, int, int]:
    return len(result["items"]), len(result["uncertain"]), sum(row["item"]["amount"] for row in result["items"])


def stream_source(images: Images) -> AsyncIterator[dict]:
    return receipt_events(config_path(), images)


def review_item(event: dict) -> tuple[str, dict]:
    draft = event["item"]
    certain = draft["certain"]
    if not isinstance(certain, bool):
        raise ValueError("是否确定必须是布尔值")
    row = validate_row({
        "name": draft.get("name", ""), "price": draft.get("price", ""),
        "quantity": draft.get("qty", ""), "discount": draft.get("discount", ""),
        "amount": draft.get("paid", ""), "note": draft.get("note", ""),
    })
    ready = certain and "item" in row and not row.get("issue")
    return ("items" if ready else "uncertain"), {**row, "seq": event["seq"], "certain": certain}


class LiveJob:
    def __init__(self):
        self.status = "waiting"
        self.rows: list[tuple[str, dict]] = []
        self.changed = asyncio.Event()

    def notify(self):
        self.changed.set()
        self.changed = asyncio.Event()

    async def events(self):
        cursor = 0
        while self.status in ("waiting", "streaming"):
            change = self.changed
            data = {"status": self.status, "offset": cursor, "rows": self.rows[cursor:]}
            cursor = len(self.rows)
            yield f"data: {encode(data)}\n\n"
            while not change.is_set():
                try:
                    await asyncio.wait_for(change.wait(), 12)
                except TimeoutError:
                    yield ": heartbeat\n\n"
        yield "event: finished\ndata: {}\n\n"


class RecognitionJobs:
    def __init__(self, db):
        self.db = db
        self.live: dict[str, LiveJob] = {}
        self.tasks: set[asyncio.Task] = set()

    async def close(self):
        tasks = list(self.tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def start(self, identity: str, thumbnails: list[bytes], images: Images, source: StreamSource) -> dict:
        job_id = uuid4().hex
        created = datetime.now().astimezone().isoformat()
        with self.db() as connection:
            connection.execute("BEGIN IMMEDIATE")
            if not connection.execute("SELECT 1 FROM projects WHERE id=?", (identity,)).fetchone():
                raise HTTPException(404, "账单不存在或已被删除")
            check_idle(connection, identity)
            connection.execute("""
                INSERT INTO recognition_jobs(id, project, created, imageCount, status) VALUES (?,?,?,?,'waiting')
            """, (job_id, identity, created, len(images)))
            connection.executemany("INSERT INTO recognition_thumbnails(job, position, thumbnail) VALUES (?,?,?)",
                                   [(job_id, index, thumb) for index, thumb in enumerate(thumbnails)])
            connection.executemany("INSERT INTO recognition_previews(job, position, preview, model_mime) VALUES (?,?,?,?)",
                                   [(job_id, index, image.content, image.mime) for index, image in enumerate(images)])
        self.live[job_id] = LiveJob()
        task = asyncio.create_task(self.run(job_id, images, source))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return {"id": job_id, "created": created, "imageCount": len(images), "status": "waiting",
                "version": 0, "count": 0, "pending": 0, "total": 0, "error": None}

    async def run(self, job_id: str, images: Images, source: StreamSource):
        live = self.live[job_id]
        result = {group: [] for group in GROUPS}
        counts = {"certain": 0, "uncertain": 0}
        metrics = {}
        complete = False
        error = "识别已中断，请重新选择图片。"
        try:
            async with asyncio.timeout(900), aclosing(source(images)) as stream:
                async for event in stream:
                    kind = event["type"]
                    if complete:
                        raise ValueError
                    if kind == "prepared" and not metrics and len(event["images"]) == len(images):
                        metrics["images"] = event["images"]
                    elif kind == "visible" and metrics and live.status == "waiting":
                        with self.db() as connection:
                            connection.execute("UPDATE recognition_jobs SET status='streaming' WHERE id=?", (job_id,))
                        live.status = "streaming"
                        live.notify()
                    elif kind == "item" and live.status == "streaming":
                        if type(event["seq"]) is not int or event["seq"] != len(live.rows) + 1:
                            raise ValueError
                        group, row = review_item(event)
                        counts["certain" if row["certain"] else "uncertain"] += 1
                        live.rows.append((group, row))
                        metrics.setdefault("timings", []).append({
                            "seq": row["seq"], "start_ms": event.get("start_ms"), "at_ms": event.get("at_ms"),
                        })
                        live.notify()
                    elif kind == "done" and live.status == "streaming":
                        if event["counts"] != counts or not all(type(value) is int for value in event["counts"].values()):
                            raise ValueError
                        metrics.update(event)
                        complete = True
                    else:
                        raise ValueError
            if not complete:
                raise ValueError
            error = None
        except TimeoutError:
            error = "识别超时，请重试。"
        except ValueError:
            error = "识别结果不完整或格式异常，请重试。"
        except Exception:
            error = "识别失败，请稍后重试。"
        finally:
            for group, row in live.rows:
                result[group].append(row)
            live.status = "failed" if error else "completed"
            try:
                with self.db() as connection:
                    connection.execute("""
                        UPDATE recognition_jobs SET status=?, original=?, count=?, pending=?, total=?, error=?, metrics=? WHERE id=?
                    """, (live.status, encode(result), *totals(result), error, encode(metrics), job_id))
            finally:
                self.live.pop(job_id, None)
                live.notify()
                slots.release()


@router.post("", status_code=202)
async def start(request: Request, identity: str):
    source = getattr(request.app.state, "recognition_source", stream_source)
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "图片识别正在忙，请稍后重试。")
    try:
        images = [await run_in_threadpool(prepare_image, mime, content) for mime, content in await verified_images(request)]
        thumbnails = [await run_in_threadpool(thumbnail, image.content) for image in images]
        return request.app.state.jobs.start(identity, thumbnails, images, source)
    except BaseException:
        slots.release()
        raise


@router.get("")
def history(request: Request, identity: str):
    with request.app.state.jobs.db() as connection:
        rows = connection.execute("""
            SELECT id, created, imageCount, status, version, count, pending, total, error
            FROM recognition_jobs WHERE project=? ORDER BY created DESC
        """, (identity,))
        return {"jobs": [dict(row) for row in rows]}


def stored_image(request: Request, identity: str, job_id: str, position: int, full: bool):
    with request.app.state.jobs.db() as connection:
        row = connection.execute("""
            SELECT COALESCE(preview, thumbnail) AS content, model_mime, previews.job IS NOT NULL AS has_preview
            FROM recognition_thumbnails AS thumbs JOIN recognition_jobs ON id=thumbs.job
            LEFT JOIN recognition_previews AS previews ON ? AND previews.job=thumbs.job AND previews.position=thumbs.position
            WHERE project=? AND thumbs.job=? AND thumbs.position=?
        """, (full, identity, job_id, position)).fetchone()
    if not row:
        raise HTTPException(404, "缩略图不存在")
    source = "model" if row["model_mime"] else "preview" if row["has_preview"] else "thumbnail"
    return Response(row["content"], media_type=row["model_mime"] or "image/jpeg",
                    headers={"Cross-Origin-Resource-Policy": "same-origin", "X-Receipt-Image": source})


@router.get("/{job_id}/thumbnails/{position}")
def thumbnail_image(request: Request, identity: str, job_id: str, position: int):
    return stored_image(request, identity, job_id, position, full=False)


@router.get("/{job_id}/previews/{position}")
def preview_image(request: Request, identity: str, job_id: str, position: int):
    return stored_image(request, identity, job_id, position, full=True)


def record(connection, identity, job_id):
    row = connection.execute("SELECT * FROM recognition_jobs WHERE project=? AND id=?", (identity, job_id)).fetchone()
    if not row:
        raise HTTPException(404, "识别记录不存在")
    return row


@router.get("/{job_id}")
def detail(request: Request, identity: str, job_id: str):
    with request.app.state.jobs.db() as connection:
        data = dict(record(connection, identity, job_id))
        model_count = connection.execute("SELECT count(model_mime) FROM recognition_previews WHERE job=?", (job_id,)).fetchone()[0]
        data["hasModelImages"] = model_count == data["imageCount"]
    review = data.pop("review")
    original = data.pop("original")
    data.pop("project")
    data["metrics"] = json.loads(data["metrics"] or "{}")
    data["result"] = json.loads(review or original) if original else {group: [] for group in GROUPS}
    return data


@router.get("/{job_id}/events")
async def events(request: Request, identity: str, job_id: str):
    jobs = request.app.state.jobs
    with jobs.db() as connection:
        record(connection, identity, job_id)
    live = jobs.live.get(job_id)
    if not live:
        return StreamingResponse(iter(["event: finished\ndata: {}\n\n"]), media_type="text/event-stream")
    return StreamingResponse(live.events(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


def checked_review(payload: dict, original: dict) -> dict:
    if not isinstance(payload, dict) or set(payload) != set(GROUPS) or not all(isinstance(rows, list) for rows in payload.values()):
        raise ValueError("核对分组不正确")
    originals = [row for group in GROUPS for row in original[group]]
    if sum(map(len, payload.values())) != len(originals) or not 1 <= len(originals) <= MAX_ITEMS:
        raise ValueError("核对前后条目数量不一致或没有可编辑的条目")
    remaining = {row["seq"]: row["certain"] for row in originals}
    result = {group: [] for group in GROUPS}
    for group in GROUPS:
        for entry in payload[group]:
            if not isinstance(entry, dict) or type(entry.get("seq")) is not int or entry["seq"] not in remaining:
                raise ValueError("核对条目序号缺失、重复或无效，请重新打开后核对。")
            fields = entry.copy()
            seq = fields.pop("seq")
            checked = validate_row(fields)
            if group == "items":
                if "item" not in checked:
                    raise ValueError(f"第 {seq} 项：{checked['issue']}")
                checked["discount"] = checked["item"]["discount"]
                checked.pop("issue", None)
            result[group].append({**checked, "seq": seq, "certain": remaining.pop(seq)})
        result[group].sort(key=lambda row: row["seq"])
    return result


@router.patch("/{job_id}")
def review(request: Request, identity: str, job_id: str, version: int, payload: dict):
    with request.app.state.jobs.db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        check_idle(connection, identity)
        row = record(connection, identity, job_id)
        if row["status"] != "completed" or row["version"] != version:
            raise HTTPException(409, "识别记录已变更，请重新打开后核对。")
        result = checked_review(payload, json.loads(row["original"]))
        connection.execute("""
            UPDATE recognition_jobs SET review=?, version=version+1, count=?, pending=?, total=? WHERE id=?
        """, (encode(result), *totals(result), job_id))
    return {"version": version + 1, "result": result}
