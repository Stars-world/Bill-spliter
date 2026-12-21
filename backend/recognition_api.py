from contextlib import aclosing
from threading import BoundedSemaphore

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.formparsers import MultiPartException, MultiPartParser

from .excel_import import MAX_UPLOAD_BYTES, InvalidBill
from .receipt_stream import stream_receipt
from .recognition import (MAX_IMAGES, MAX_IMAGE_BYTES, MAX_TOTAL_BYTES, RecognitionUnavailable, _image_type,
                          config_path, recognize_images, recognize_workbook, validate_row)

router = APIRouter(prefix="/api")
slots = BoundedSemaphore(2)
MAX_MULTIPART_BYTES = MAX_TOTAL_BYTES + 64 * 1024
LIMITS = {"/api/recognize": MAX_MULTIPART_BYTES, "/api/recognize/stream": MAX_MULTIPART_BYTES,
          "/api/recognize/validate": 64 * 1024, "/api/import": MAX_UPLOAD_BYTES}


class ImageForm(MultiPartParser):
    spool_max_size = MAX_MULTIPART_BYTES


async def request_guard(request: Request, call_next):
    if request.url.path.startswith("/api/") and request.method not in ("GET", "HEAD"):
        if request.headers.get("x-split-bill") != "1":
            return JSONResponse({"detail": "请求来源不正确"}, 403)
        length = request.headers.get("content-length", "0" if request.method == "DELETE" else "")
        path = request.url.path.rstrip("/")
        limit = MAX_MULTIPART_BYTES if path.endswith("/recognitions") else LIMITS.get(path, 12 * 1024 * 1024)
        if not length.isdecimal() or len(length) > 10 or int(length) > limit:
            return JSONResponse({"detail": "请求数据过大"}, 413)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store, no-transform" if response.headers.get("X-Accel-Buffering") == "no" else "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


async def read_images(request: Request) -> list[bytes]:
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "multipart/form-data":
        raise HTTPException(422, "请使用 images 字段上传 1 至 8 张图片")
    parser = ImageForm(request.headers, request.stream(), max_files=MAX_IMAGES, max_fields=0)
    try:
        form = await parser.parse()
    except (MultiPartException, ValueError):
        raise HTTPException(422, "请使用 images 字段上传 1 至 8 张图片") from None
    try:
        if set(form) != {"images"}:
            raise HTTPException(422, "请使用 images 字段上传 1 至 8 张图片")
        files = form.getlist("images")
        if sum(file.size for file in files) > MAX_TOTAL_BYTES:
            raise HTTPException(413, "图片总大小不能超过 32 MiB")
        return [await file.read() for file in files]
    finally:
        await form.close()


async def verified_images(request: Request) -> list[tuple[str, bytes]]:
    images = await read_images(request)
    if any(len(image) > MAX_IMAGE_BYTES for image in images):
        raise HTTPException(413, "单张图片不能超过 10 MiB")
    try:
        verified = [(await run_in_threadpool(_image_type, image), image) for image in images]
    except Exception:
        raise HTTPException(422, "请上传有效的 PNG、JPG 或 WebP 静态图片，像素不能超过 2400 万。") from None
    return verified


class ReceiptResponse(StreamingResponse):
    async def __call__(self, scope, receive, send):
        try:
            async with aclosing(self.body_iterator):
                await super().__call__(scope, receive, send)
        finally:
            slots.release()


@router.post("/recognize/stream")
async def recognize_stream(request: Request):
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "图片识别正在忙，请稍后重试")
    try:
        images = await verified_images(request)
        return ReceiptResponse(stream_receipt(config_path(), images), media_type="application/x-ndjson",
                               headers={"X-Accel-Buffering": "no"})
    except BaseException:
        slots.release()
        raise


@router.post("/recognize")
async def recognize(request: Request):
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "图片识别正在忙，请稍后重试")
    try:
        images = await read_images(request)
        try:
            return await run_in_threadpool(recognize_images, images)
        except RecognitionUnavailable as error:
            raise HTTPException(503, str(error)) from None
    finally:
        slots.release()


@router.post("/import")
async def preview(request: Request):
    if not slots.acquire(blocking=False):
        raise HTTPException(429, "文件核对正在忙，请稍后重试")
    try:
        return await run_in_threadpool(recognize_workbook, await request.body())
    except InvalidBill as error:
        raise HTTPException(422, str(error)) from None
    finally:
        slots.release()


@router.post("/recognize/validate")
async def validate(request: Request):
    try:
        return validate_row(await request.json())
    except (ValueError, RecursionError):
        raise HTTPException(422, "请按账单模板提交六个文本字段") from None


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.middleware("http")(request_guard)
app.include_router(router)
