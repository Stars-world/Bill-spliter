import asyncio
import base64
import json
import time
import tomllib
from contextlib import aclosing
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from . import PROMPTS
from .excel_import import COUPON_PREFIX
from .prepare_images import PreparedImage, prepare_image

PROMPT = (PROMPTS / 'image-structure.txt').read_bytes().decode('utf-8')
COLUMNS = ('name', 'price', 'qty', 'discount', 'paid', 'certain', 'note')
MIME_TYPES = {'image/jpeg', 'image/png', 'image/webp'}
MAX_BYTES = 2 * 1024 * 1024
MAX_ITEMS = 1000


def build_request(config_path, images):
    config = tomllib.loads(Path(config_path).read_text(encoding='utf-8-sig'))
    endpoint = config['endpoint'].strip().rstrip('/')
    address = urlsplit(endpoint)
    if address.scheme != 'https' or not address.hostname or address.username is not None or address.query or address.fragment:
        raise ValueError('需要可信的 HTTPS 服务地址')
    if address.path.endswith('/v1'):
        endpoint += '/chat/completions'
    if not endpoint.endswith('/v1/chat/completions'):
        raise ValueError('需要 Chat Completions 接口')
    model = config['chat_model'].strip()
    key = config['api_key'].strip()
    if not model or not key or not 1 <= len(images) <= 8:
        raise ValueError('请检查模型配置和图片数量')
    content = []
    preparation = []
    for source in images:
        if isinstance(source, PreparedImage):
            mime, image, info = source
        else:
            mime, image = source
            if mime not in MIME_TYPES or not image:
                raise ValueError('需要已验证的 JPEG、PNG 或 WebP')
            mime, image, info = prepare_image(mime, image)
        preparation.append(info)
        url = f'data:{mime};base64,' + base64.b64encode(image).decode('ascii')
        content.append({'type': 'image_url', 'image_url': {'url': url}})
    content.append({'type': 'text', 'text': PROMPT})
    body = {
        'model': model, 'messages': [{'role': 'user', 'content': content}],
        'stream': True, 'stream_options': {'include_usage': True},
    }
    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json',
               'Accept': 'text/event-stream', 'Accept-Encoding': 'identity'}
    return endpoint, headers, json.dumps(body, ensure_ascii=False).encode('utf-8'), preparation


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('重复 JSON 键')
    return result


def decode_item(row):
    if not isinstance(row, list) or len(row) not in (6, 7) or not isinstance(row[5], bool):
        raise ValueError('账目需要六列或七列，第六列必须是布尔值')
    item = {}
    for key, value in zip(COLUMNS, row):
        if key != 'certain':
            if not isinstance(value, str) or value.strip().lower() == 'null':
                raise ValueError('除确定标记外，账目各列必须是字符串，不能填 null 或数值')
            if not value.strip():
                if key == 'note' or value != '':
                    raise ValueError('仅前五列可用空字符串占位，无备注时省略第七列')
                continue
            value.encode('utf-8')
        item[key] = value
    if not item.keys() - {'certain', 'note'}:
        raise ValueError('账目不能是空行')
    return item


def decode_coupon(row):
    if not isinstance(row, list) or len(row) not in (3, 4) or not isinstance(row[2], bool):
        raise ValueError('优惠券需要三列或四列，第三列必须是布尔值')
    name, price, certain, *note = row
    if name == price == '':
        raise ValueError('优惠券不能是空行')
    item = decode_item([name, price, '1', '', '', certain, *note])
    title = item.get('name', '优惠券').strip()
    item['name'] = title if COUPON_PREFIX.match(title) else '优惠券：' + title
    return item


class Draft:
    def __init__(self):
        self.decoder = json.JSONDecoder(object_pairs_hook=unique_object)
        self.parts = []
        self.size = 0
        self.pending = ''
        self.section = '账目'
        self.sections = {}
        self.count = 0
        self.certain = 0
        self.state = 'root'
        self.start_ms = None

    def feed(self, text, at_ms):
        self.size += len(text.encode('utf-8'))
        if self.size > MAX_BYTES or '\n' in text or '\r' in text:
            raise ValueError('模型正文超长或不是单行 JSON')
        self.parts.append(text)
        self.pending += text
        while self.pending:
            self.pending = self.pending.lstrip(' \t')
            if not self.pending:
                break
            first = self.pending[0]
            consumed = 1
            if self.state == 'root' and first == '{':
                self.state = 'key'
            elif self.state == 'key' and first == '"':
                try:
                    key, consumed = self.decoder.raw_decode(self.pending)
                except json.JSONDecodeError:
                    if len(self.pending) > 128:
                        raise ValueError('顶层键名过长') from None
                    break
                if key != self.section:
                    raise ValueError('需要先输出“账目”数组，末尾可选“优惠券”数组')
                self.sections[key] = []
                self.state = 'colon'
            elif self.state == 'colon' and first == ':':
                self.state = 'array'
            elif self.state == 'array' and first == '[':
                self.state = 'first'
            elif self.state in ('first', 'next') and first == '[':
                if self.start_ms is None:
                    self.start_ms = at_ms
                try:
                    row, consumed = self.decoder.raw_decode(self.pending)
                except json.JSONDecodeError:
                    if len(self.pending) > 16384:
                        raise ValueError('未闭合条目过长') from None
                    break
                if consumed > 16384 or self.count >= MAX_ITEMS:
                    raise ValueError('条目过长或数量超限')
                item = decode_coupon(row) if self.section == '优惠券' else decode_item(row)
                self.sections[self.section].append(row)
                self.count += 1
                self.certain += item['certain']
                self.state = 'after_item'
                yield {'type': 'item', 'seq': self.count, 'item': item,
                       'start_ms': self.start_ms, 'at_ms': at_ms}
                self.start_ms = None
            elif self.state in ('first', 'after_item') and first == ']':
                self.state = 'after_array'
            elif self.state == 'after_item' and first == ',':
                self.state = 'next'
            elif self.state == 'after_array' and first == ',' and self.section == '账目':
                self.section = '优惠券'
                self.state = 'key'
            elif self.state == 'after_array' and first == '}':
                self.state = 'end'
            else:
                raise ValueError('模型正文结构错误')
            self.pending = self.pending[consumed:]

    def finish(self):
        text = ''.join(self.parts)
        if self.state != 'end' or not text.startswith('{') or not text.endswith('}'):
            raise ValueError('模型正文不完整')
        if self.decoder.decode(text) != self.sections:
            raise ValueError('完整结果与逐条结果不一致')
        return {'certain': self.certain, 'uncertain': self.count - self.certain}


async def sse_data(lines):
    fields = []
    size = 0
    async for line in lines:
        if line == '':
            if fields:
                yield '\n'.join(fields)
                fields.clear()
                size = 0
        elif line == 'data' or line.startswith('data:'):
            value = line[5:].removeprefix(' ')
            size += len(value) + 1
            if size > MAX_BYTES:
                raise ValueError('SSE 帧过大')
            fields.append(value)


def token_usage(usage, duration_ms):
    inputs = usage.get('prompt_tokens_details') or {}
    outputs = usage.get('completion_tokens_details') or {}
    completion = usage.get('completion_tokens')
    reasoning = outputs.get('reasoning_tokens')
    visible = outputs.get('text_tokens')
    if completion is not None and reasoning is not None:
        visible = completion - reasoning
    speed = (visible - 1) * 1000 / duration_ms if visible and duration_ms else None
    return {
        'input_tokens': usage.get('prompt_tokens'), 'image_tokens': inputs.get('image_tokens'),
        'text_tokens': inputs.get('text_tokens'), 'cached_tokens': inputs.get('cached_tokens'),
        'output_tokens': completion, 'reasoning_tokens': reasoning, 'visible_tokens': visible,
        'total_tokens': usage.get('total_tokens'), 'visible_tps': speed,
    }


async def receive(lines, elapsed, *, notify_first=False):
    draft = Draft()
    usage = {}
    first_ms = last_ms = first_item_ms = None
    stopped = False
    async for payload in sse_data(lines):
        moment = elapsed()
        if payload.strip() == '[DONE]':
            if not stopped:
                raise ValueError('没有正常结束标志')
            counts = draft.finish()
            duration = last_ms - first_ms
            yield {'type': 'done', 'counts': counts, 'first_visible_ms': first_ms,
                   'first_item_ms': first_item_ms, 'visible_duration_ms': duration,
                   'done_ms': moment, 'usage': token_usage(usage, duration)}
            return
        frame = json.loads(payload)
        if not isinstance(frame, dict) or frame.get('error'):
            raise ValueError('模型服务返回错误')
        if frame.get('usage'):
            usage = frame['usage']
        for choice in frame.get('choices') or []:
            if choice.get('index', 0) != 0:
                raise ValueError('只接受一个候选回复')
            delta = choice.get('delta') or {}
            if delta.get('refusal') or delta.get('tool_calls'):
                raise ValueError('不是账目回复')
            text = delta.get('content')
            if text:
                if stopped or not isinstance(text, str):
                    raise ValueError('正文片段异常')
                if first_ms is None:
                    first_ms = moment
                    if notify_first:
                        yield {'type': 'visible'}
                last_ms = moment
                for event in draft.feed(text, moment):
                    if first_item_ms is None:
                        first_item_ms = moment
                    yield event
            reason = choice.get('finish_reason')
            if reason is not None:
                if reason != 'stop':
                    raise ValueError('模型未正常结束')
                stopped = True
    raise ValueError('未收到 [DONE]')


def ndjson(event):
    return (json.dumps(event, ensure_ascii=False, allow_nan=False, separators=(',', ':')) + '\n').encode('utf-8')


async def receipt_events(config_path, images):
    endpoint, headers, body, preparation = await asyncio.to_thread(build_request, config_path, images)
    yield {'type': 'prepared', 'images': preparation}
    async with httpx.AsyncClient(timeout=httpx.Timeout(150, connect=25), trust_env=False, follow_redirects=False) as client:
        started = time.perf_counter_ns()

        def elapsed():
            return round((time.perf_counter_ns() - started) / 1e6, 4)

        final = None
        async with client.stream('POST', endpoint, headers=headers, content=body) as response:
            mime = response.headers.get('content-type', '').split(';')[0].strip().lower()
            if response.status_code != 200 or mime != 'text/event-stream':
                raise ValueError('模型服务没有返回 SSE')
            response.encoding = 'utf-8'
            async with aclosing(receive(response.aiter_lines(), elapsed, notify_first=True)) as events:
                async for event in events:
                    if event['type'] == 'done':
                        final = event
                    else:
                        yield event
        if final is None:
            raise ValueError('没有完整结果')
        final['total_ms'] = elapsed()
    yield final


async def stream_receipt(config_path, images):
    try:
        async with aclosing(receipt_events(config_path, images)) as events:
            async for event in events:
                if event['type'] != 'visible':
                    yield ndjson(event)
    except (httpx.HTTPError, OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        yield ndjson({'type': 'error', 'message': '识别失败或结果不完整，请重试或手动核对。'})
