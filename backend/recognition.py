import base64
import http.client
import json
import os
import tomllib
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Literal
from urllib.parse import SplitResult, urlsplit

from PIL import Image

from . import PROMPTS, ROOT
from .billing import line_amount
from .excel_import import COUPON_PREFIX, HEADERS, parse_excel, preview_item, read_item

CONFIG = ROOT / "config" / "recognition.toml"
PROMPT = PROMPTS / "prompt.txt"
FILE_PROMPT = PROMPTS / "file-prompt.txt"
FILE_BATCH_SIZE = 100
FIELDS = ("name", "price", "quantity", "discount", "amount", "note")
MAX_IMAGES = 8
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_TOTAL_BYTES = 32 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_RESPONSE_BYTES = 2 * 1024 * 1024


class RecognitionUnavailable(Exception):
    pass


def config_path() -> Path:
    return Path(os.environ.get("BILL_RECOGNITION_CONFIG", CONFIG))


@dataclass(frozen=True, repr=False)
class _Settings:
    endpoint: SplitResult
    model: str
    api_key: str
    prompt: str


def _settings(model_field: Literal["ocr_model", "chat_model"]) -> _Settings:
    is_ocr = model_field == "ocr_model"
    try:
        values = tomllib.loads(config_path().read_text(encoding="utf-8-sig"))
        endpoint, key = values.get("endpoint"), values.get("api_key")
        model = values.get(model_field, values.get("model") if is_ocr else None)
        if not all(isinstance(value, str) and value.strip() for value in (endpoint, model, key)):
            raise ValueError
        parsed = urlsplit(endpoint.strip())
        if (parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.port == 0
                or parsed.username is not None or parsed.fragment or not parsed.path):
            raise ValueError
        path = parsed.path.rstrip("/")
        if path.endswith("/v1"):
            path += "/chat/completions"
        parsed = parsed._replace(path=path or "/")
        prompt = (PROMPT if is_ocr else FILE_PROMPT).read_text(encoding="utf-8")
        if not prompt.strip():
            raise ValueError
        return _Settings(parsed, model.strip(), key.strip(), prompt)
    except (OSError, ValueError):
        service = "图片识别" if is_ocr else "文件核对"
        raise RecognitionUnavailable(f"{service}尚未配置或配置无效，请联系管理员检查服务端配置。") from None


def validate_row(row: dict[str, str], *, require_complete: bool = True) -> dict:
    if not isinstance(row, dict) or set(row) != set(FIELDS) or not all(isinstance(value, str) for value in row.values()):
        raise ValueError("请按账单模板提交六个文本字段")
    for value in row.values():
        value.encode("utf-8")
    values = [row[field].strip() for field in FIELDS]
    name, price, quantity, discount, amount, _ = values
    if require_complete:
        missing = [label for label, value in zip(HEADERS[:3], values[:3], strict=True) if not value]
        if missing:
            return {**row, "issue": "请补全" + "、".join(missing)}
    try:
        coupon = COUPON_PREFIX.match(name)
        if coupon:
            if price and amount and line_amount(price, "1", "") != line_amount(amount, "1", ""):
                raise ValueError("优惠券单价和实付不一致，请核对")
        elif not price and quantity:
            raise ValueError("请补全单价，再核对数量及整行金额")
        item = preview_item(read_item(values, []))
    except ValueError as error:
        return {**row, "issue": str(error)}
    result = {**row, "item": item}
    if coupon and not (amount or price).startswith("-"):
        result["issue"] = "优惠券按负金额抵扣，请确认金额方向"
    elif not coupon and price and amount and item["amount"] != line_amount(price, quantity or "1", discount):
        result["issue"] = "票面金额与计算结果不一致，已按实付反算折扣，请确认"
    return result


def _parse_rows(content: str) -> dict:
    data = json.loads(content, parse_float=str, parse_int=str)
    groups = ("账目", "不确定项目")
    if not isinstance(data, dict) or not all(isinstance(data.get(group), list) for group in groups):
        raise ValueError
    if sum(len(data[group]) for group in groups) > 1000:
        raise ValueError
    results = {"items": [], "uncertain": []}
    for group in groups:
        for raw in data[group]:
            if not isinstance(raw, dict):
                raise ValueError
            row = {}
            for key, header in zip(FIELDS, HEADERS, strict=True):
                value = raw.get(header)
                if value is not None and not isinstance(value, str):
                    raise ValueError
                row[key] = value or ""
            review = validate_row(row, require_complete=False)
            target = "uncertain" if group == "不确定项目" or "issue" in review else "items"
            results[target].append(review)
    return results


def _image_type(content: bytes) -> str:
    with Image.open(BytesIO(content), formats=("PNG", "JPEG", "WEBP")) as image:
        if image.width * image.height > MAX_PIXELS or getattr(image, "is_animated", False):
            raise ValueError
        mime = Image.MIME[image.format]
        image.verify()
    with Image.open(BytesIO(content), formats=("PNG", "JPEG", "WEBP")) as image:
        image.load()
    return mime


def _complete(settings: _Settings, messages: list[dict]) -> str:
    payload = {"model": settings.model, "messages": messages}
    endpoint = settings.endpoint
    connection = http.client.HTTPSConnection if endpoint.scheme == "https" else http.client.HTTPConnection
    client = connection(endpoint.hostname, endpoint.port, timeout=90)
    try:
        path = endpoint.path + ("?" + endpoint.query if endpoint.query else "")
        client.request("POST", path, body=json.dumps(payload, ensure_ascii=False).encode("utf-8"), headers={
            "Authorization": f"Bearer {settings.api_key}", "Content-Type": "application/json",
        })
        with client.getresponse() as response:
            if response.status != 200:
                raise ValueError
            body = response.read(MAX_RESPONSE_BYTES + 1)
            if len(body) > MAX_RESPONSE_BYTES:
                raise ValueError
    finally:
        client.close()
    message = json.loads(body)["choices"][0]["message"]["content"].strip()
    if message.startswith("```") and message.endswith("```"):
        message = message[3:-3].removeprefix("json").strip()
    return message


def _recognize_one(content: bytes, mime: str, settings: _Settings) -> dict:
    encoded = base64.b64encode(content).decode("ascii")
    message = _complete(settings, [{"role": "user", "content": [
        {"type": "text", "text": settings.prompt},
        {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}},
    ]}])
    return _parse_rows(message)


def recognize_images(images: list[bytes]) -> dict:
    if not 1 <= len(images) <= MAX_IMAGES or not all(isinstance(image, bytes) for image in images):
        raise ValueError("请上传 1 至 8 张图片")
    if sum(map(len, images)) > MAX_TOTAL_BYTES:
        raise ValueError("图片总大小不能超过 32 MiB")
    settings = _settings("ocr_model")
    results = []
    for index, content in enumerate(images):
        result = {"index": index, "items": [], "uncertain": []}
        results.append(result)
        if len(content) > MAX_IMAGE_BYTES:
            result["error"] = "单张图片不能超过 10 MiB"
            continue
        try:
            mime = _image_type(content)
        except Exception:
            result["error"] = "请上传有效的 PNG、JPG 或 WebP 静态图片，像素不能超过 2400 万"
            continue
        try:
            result.update(_recognize_one(content, mime, settings))
        except TimeoutError:
            result["error"] = "图片识别超时，请重试"
        except Exception:
            result["error"] = "图片识别失败，请重试或手动录入"
    return {"results": results}


def _review_batch(rows: list[dict], settings: _Settings) -> list[dict]:
    message = _complete(settings, [
        {"role": "system", "content": settings.prompt},
        {"role": "user", "content": json.dumps(rows, ensure_ascii=False, separators=(",", ":"))},
    ])
    flagged = json.loads(message)["不确定项目"]
    if not isinstance(flagged, list) or len(flagged) > len(rows):
        raise ValueError
    available = {row["序号"] for row in rows}
    issues = []
    for entry in flagged:
        number, reason = entry["序号"], entry["原因"]
        if type(number) is not int or number not in available or not isinstance(reason, str) or not reason.strip():
            raise ValueError
        available.remove(number)
        reason = reason.strip()[:120]
        reason.encode("utf-8")
        issues.append({"index": number - 1, "reason": reason})
    return issues


def recognize_workbook(content: bytes) -> dict:
    data = parse_excel(content)
    rows = data["rows"]
    preview = {"members": data["members"], "items": [preview_item(item) for item in data["items"]]}
    issues = []
    try:
        settings = _settings("chat_model")
        for start in range(0, len(rows), FILE_BATCH_SIZE):
            issues.extend(_review_batch(rows[start:start + FILE_BATCH_SIZE], settings))
    except RecognitionUnavailable:
        warning = "文件核对未配置，已按 Excel 模板解析，请自行核对。"
    except Exception:
        warning = "文件核对未完成，已按 Excel 模板解析，请自行核对。"
    else:
        return {**preview, "review": {"status": "checked", "issues": issues}}
    return {**preview, "review": {"status": "incomplete", "issues": issues, "warning": warning}}
