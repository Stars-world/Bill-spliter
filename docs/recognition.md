# 账单导入服务

## 后端配置

编辑项目目录下的 `config/recognition.toml`，按 UTF-8 保存。如果文件不存在，先复制 [recognition.example.toml](../config/recognition.example.toml)，不要覆盖已有配置。各入口共用一个 OpenAI 兼容的 Chat Completions 服务和密钥：

```toml
endpoint = "https://example.com/v1"
ocr_model = "gpt-6.3-astra"
chat_model = "gpt-6.3-astra"
api_key = "仅在本机填写"
```

流式识别要求 HTTPS，`endpoint` 以 `/v1` 或 `/v1/` 结尾时自动补 `/chat/completions`，也可填以 `/v1/chat/completions` 结尾的完整地址。服务每次请求只读配置，不回写，不提供配置读写接口。真实配置已被 Git 忽略，不要放入前端、命令行或聊天。可用后端环境变量 `BILL_RECOGNITION_CONFIG` 指向其他 TOML 文件。旧字段 `model` 仅在缺少 `ocr_model` 时兼容旧接口。

| 入口 | 后端选择 | 发给模型的内容 |
| --- | --- | --- |
| 网页账单识别、独立流式识别 | `chat_model` | 一条消息，按上传顺序放入全部图片，末尾追加[图片提示词](../backend/prompts/image-structure.txt)，只发一次请求 |
| 旧版 `POST /api/recognize` | `ocr_model` | 每次一张原图和[旧版提示词](../backend/prompts/prompt.txt)，保留逐图响应供已有调用方使用 |
| 上传文件 | `chat_model` | 本地校验通过后，发送[文件核对提示词](../backend/prompts/file-prompt.txt)、连续序号和第一张「账单」表的前六列文本，每批最多 100 条。不发送工作簿、其他工作表或成员分配列 |
| 修改条目后校验 | 不调用模型 | 仅在 Python 端校验和计价 |

图片在点击「开始识别」后才上传；选择或拖入 Excel 则立即开始核对。名称、备注、图片及其元数据中可能包含个人信息，请仅上传允许该服务处理的内容。局域网共享模式下，能连接的人也能查看识别记录、调用识别、消耗额度；请求头校验不是用户鉴权。

## 核对与导入

- 每批 1–8 张静态 JPG、PNG 或 WebP；单张最多 10 MiB、2400 万像素，合计最多 32 MiB。在服务端按 EXIF 校正方向，长边不超过 1728、短边不超过 1296，等比缩小、不放大。未超限且方向正常的图片以原字节发送。
- 多张图合并返回一份结果，不推测每项来自哪张图片。导入时可新建一个账目或追加到已有账目。要保留不同小票的归属，请分批识别。
- 图片识别在原位显示待确认行，只有当前确定的行参与合计。每行须明确填写条目名称、单价和数量；实付可留空，不能代替单价或数量。票面有同一商品的数量、行金额和明确优惠时，模型可反推单价，唯一且验算相符、无其他疑点的条目直接记账。例如 4 件共减 32 元、实付 79.60 元，单价为 27.90 元。不能用整单券反推单价。
- 模型返回的条目仍缺项时，即使标记确定也需补全；服务端不猜单价或默认数量。独立整单券若只识别出实付，核对时补填负单价和数量 1。商品票面实付与折扣计算结果不一致时，按有效实付反算整行减免，标为待确认。实付超出原价范围时须先修正。
- 识别历史单独保存结果、核对修改、JPEG 缩略图（长边最多 256 像素）和模型输入图。全屏查看直接读取模型请求使用的图片字节，不再次压缩；旧记录仅可查看当时保存的预览图或缩略图。未缩小且无需旋转的图片保留原字节，可能含 EXIF 等元数据。共享局域网内能访问账单的人也能查看这些图片。删除整张账单时一并删除历史和图片。导入前的核对不会修改账单，导入后再改历史也不会回写已有条目。
- Excel 必须符合[模板和计算规则](excel.md)。金额、优惠券、成员和份数均以本地解析为准。Chat 仅返回有疑点的条目序号和原因，不能改写数据。核对未配置或失败时页面会明确提示，仍可使用本地预览手动核对，不会改用 OCR。

## 网页后台任务（仅主服务）

以下路径以 `/api/projects/{账单ID}/recognitions` 为基准，写请求带 `X-Split-Bill: 1`。同一账单同时只能有一个活动任务；重复启动或识别期间删除整张账单会返回 409。

| 请求 | 行为 |
| --- | --- |
| `POST` 基准路径 | multipart 重复字段 `images`，返回 202 和任务 `id`。任务由服务器持有，不依赖浏览器连接 |
| `GET` 基准路径 | `jobs` 按创建时间倒序，含 `imageCount`、`status`、确定数 `count`、待确认数 `pending`、确定合计 `total`（分）及版本 |
| `GET /{id}/thumbnails/{position}` | 按上传顺序从 0 开始取缩略图，须匹配所属账单 |
| `GET /{id}/previews/{position}` | 按相同序号取模型输入图，`Content-Type` 与图片实际格式一致。响应头 `X-Receipt-Image` 为 `model`；旧记录按可用文件返回 `preview` 或 `thumbnail` |
| `GET /{id}/events` | SSE：首条或重连快照 `offset: 0` 替换草稿，后续 `offset` 等于之前已收全部行数（含待确认）。`rows` 每项为 `[业务分组, 核对行]`。收到 `finished` 后关闭连接，以详情的状态和完整结果为准 |
| `GET /{id}` | 最终状态、`result`、`metrics` 和错误提示；`hasModelImages` 表示是否保留整批模型输入图。失败任务的部分草稿只读，不可导入 |
| `PATCH /{id}?version={当前版本}` | 完整提交 `items`、`uncertain`、`skipped`，每行仅带 `seq` 和六个文本字段。返回 `{version,result}`，版本冲突返回 409，重复、缺失或无效序号返回 422 |

每条核对行都有从 1 开始的序号 `seq` 和模型最初的布尔判断 `certain`。展示时按序号合并 `items` 和 `uncertain`。是否入账只以当前分组为准：例如模型填 true 但价格矛盾时，首次归入 `uncertain`；人工确认后归入 `items`，原始判断不变。服务端从初次结果恢复 `certain`、重新核价，不接收客户端提供的 `certain/item/issue`。所有历史记录均使用同一格式，无序号的提交会被拒绝。

例如第 2 条疑似与第一张图重复，忽略时的完整请求体如下。第 1、3 条合计 2,800 分。若恢复并确认为真实复购，则三条按 1、2、3 的顺序入账，合计 3,500 分。

```json
{"items":[{"seq":1,"name":"面包","price":"7.00","quantity":"1","discount":"","amount":"7.00","note":""},{"seq":3,"name":"纯牛奶","price":"12.00","quantity":"2","discount":"3.00","amount":"","note":""}],"uncertain":[],"skipped":[{"seq":2,"name":"面包","price":"7.00","quantity":"1","discount":"","amount":"7.00","note":"疑与图1重叠"}]}
```

`waiting` 等待首段可见正文，`streaming` 逐条预览，`completed` 可核对，`failed` 需重新选择图片。`GET /api/recognitions/active` 返回有活动任务的账单 ID 列表 `projects`。网页任务与下方独立流接口共用同一套模型请求和解析代码，不要为同一批图片分别调用两个入口。

## 独立调用

以下接口既能通过主服务 `http://127.0.0.1:8769` 调用，也能在不加载网页和数据库的情况下单独运行。**不需要账单 ID、模型名或 API Key**，不写入账单或识别历史。客户端直接调用已启动的 HTTP 服务即可。

在项目目录启动独立服务（已运行主服务时可跳过）：

```powershell
uv sync --locked
uv run --locked uvicorn backend.recognition_api:app --host 127.0.0.1 --port 8770
```

在另一个 PowerShell 终端进入项目目录，设置目标地址。下文命令中的 `receipt-1.png`、`receipt-2.png` 和 `bill.xlsx` 均由调用方提供。使用主服务时将端口换成 `8769`：

```powershell
$base = 'http://127.0.0.1:8770'
$headers = @{ 'X-Split-Bill' = '1' }
```

### 1. 多图流式识别（推荐）

`POST /api/recognize/stream`，每张图片一个 `images` 字段。`-N` 关闭 curl 输出缓冲。以下命令会实际请求模型：

```powershell
curl.exe -N -sS -H 'X-Split-Bill: 1' -H 'Accept: application/x-ndjson' -F 'images=@receipt-1.png' -F 'images=@receipt-2.png' "$base/api/recognize/stream"
```

**V3 协议变更：** 独立调用方按 UTF-8 换行解析 NDJSON，不按网络分片切行。`prepared` 给出图片处理信息，随后每个 `item` 是一条完整草稿。`seq` 从 1 开始，按序读取 `item.certain`，不再返回 `group`。下例是同一份回复中的两个事件：

```jsonl
{"type":"item","seq":2,"item":{"name":"面包","price":"7.00","qty":"1","paid":"7.00","certain":false,"note":"疑与图1重叠"},"start_ms":1200,"at_ms":1500}
{"type":"item","seq":3,"item":{"name":"纯牛奶","price":"12.00","qty":"2","discount":"3.00","certain":true},"start_ms":1500,"at_ms":1760}
```

模型正文仅含一个 `账目` 数组，顺序为名称、单价、数量、折扣、实付、是否确定、可选备注。前五列缺值填空串，第六列必须是布尔值，无备注省略第七列，不接受 null。以下正文由服务端解码一次，客户端无需解析模型原文：

```json
{"账目":[["面包","7.00","1","","7.00",true],["面包","7.00","1","","7.00",false,"疑与图1重叠"],["纯牛奶","12.00","2","3.00","",true]]}
```

独立流事件省略空字段。本地单行校验时把 `name, price, qty, discount, paid, note` 映射至 `name, price, quantity, discount, amount, note`，缺项补空串。核对行的 `amount` 是票面实付（元字符串），`item.amount` 是净额（整数分）；例如牛奶可算出 2,100 分，但实付仍为空。最终 `done.counts` 为模型计数 `{"certain":2,"uncertain":1}`，不是人工核对后的业务计数。

只有收到 `done`（含条数、耗时、用量）才表示上游 `stop`、`[DONE]`、整体 JSON 与逐条结果均通过检查，仍需核对金额。`error` 或未收到 `done` 即断流均视为失败，不能将部分草稿入账。这个独立接口断开即取消，需要离页后继续识别请使用网页后台任务。

### 2. 逐图识别（兼容旧调用方）

`POST /api/recognize`，请求体为 `multipart/form-data`，一张图对应一个 `images` 文件字段，可重复 1–8 次。使用 `curl.exe -F` 自动生成 multipart 边界：

```powershell
curl.exe -sS -H 'X-Split-Bill: 1' -F 'images=@receipt-1.png' -F 'images=@receipt-2.png' "$base/api/recognize"
```

返回 `{"results":[{"index":0,"items":[],"uncertain":[]}]}`。`index` 为从 0 开始的图片顺序。逐图检查 `error`，即使 HTTP 200 也可能有单图失败。`items` 是已识别行，`uncertain` 是待核对行。每行含下文的六个字符串字段和可选的 `issue`、`item`。`amount` 是票面金额（元，可为空），`item.amount` 是核算金额（整数分）。不要把 `uncertain` 自动计入合计。

### 3. Excel → Chat

`POST /api/import`，请求体是一个已填写的 `.xlsx` 文件的**原始字节**，不是 multipart、JSON 或路径字符串。使用你自己的模板账单替换 `bill.xlsx`：

```powershell
$preview = Invoke-RestMethod -Method Post -Uri "$base/api/import" -Headers $headers -ContentType 'application/octet-stream' -InFile '.\bill.xlsx'
$preview.review | ConvertTo-Json -Depth 5
$preview.items | Select-Object name, amount, shares, locked
```

`members` 和 `items` 是本地解析的完整预览，`items[].amount` 为整数分。`review` 是模型核对结果，如 `{"status":"checked","issues":[{"index":1,"reason":"疑似将合计重复计入"}]}`。

- `index` 是 `items` **从 0 开始的下标**，不是 Excel 行号。该示例表示第二个条目有疑点。将 `issues` 对应的项排除在合计外，直到人工确认；不要重复添加已在 `items` 中的条目。
- `checked` 说明已完成核对，不表示没有疑点；`incomplete` 表示未配置或核对未完成，检查 `warning` 并人工复核。已完成批次的疑点会保留。模板格式错误直接返回 422，不请求模型。

### 4. 单行校验 → 本地计算

`POST /api/recognize/validate`，请求体为 UTF-8 JSON，六个字段都是字符串。`name`、`price`、`quantity` 必填，其余字段不填时用空串。返回一行核对结果，有 `item` 才可人工确认，没有时按 `issue` 补全后重新提交。

例如原价 100，折扣填 `20%`，实付填 `79.99`。校验结果在外层保留票面字段，并返回 `issue`、`item.discount: "20.01"` 和 `item.amount: 7999`。确认并保存到识别历史的 `items` 后，外层折扣同步为 `20.01`。普通条目入账只提交单价、数量和折扣作为计价依据，不再提交手动覆盖价或额外折扣修正。

```powershell
$row = @{ name='停车费'; price='12.50'; quantity='1'; discount=''; amount='12.50'; note='' } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri "$base/api/recognize/validate" -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($row))
```

网页后台任务、独立流式识别、逐图识别和 Excel 核对共享每进程 2 个并发名额。流开始前的错误检查响应的 `detail`：403 缺少 `X-Split-Bill: 1`，413 缺少有效 `Content-Length` 或超限，422 输入无效，429 正忙，503 旧版图片识别配置不可用。

### Python 直接调用

在项目的 uv 环境内，无需运行 HTTP 服务。流式调用使用已校验图片的 `(MIME, bytes)` 列表。`receipt_events` 比独立 HTTP 流多一个首段可见正文事件 `visible`，出错时抛出异常：

```python
import asyncio
from pathlib import Path
from backend.recognition import _image_type, config_path
from backend.receipt_stream import receipt_events

async def main():
    contents = [Path(f"receipt-{number}.png").read_bytes() for number in (1, 2)]
    images = [(_image_type(content), content) for content in contents]
    async for event in receipt_events(config_path(), images):
        print(event["type"], event.get("seq"), flush=True)

asyncio.run(main())
```

旧版逐图识别、Excel 核对和本地校验仍可使用以下方法，前两项会请求模型：

```python
from pathlib import Path
from backend.recognition import recognize_images, recognize_workbook, validate_row

images = recognize_images([Path("receipt-1.png").read_bytes()])
workbook = recognize_workbook(Path("bill.xlsx").read_bytes())
checked = validate_row({"name": "停车费", "price": "12.50", "quantity": "1", "discount": "", "amount": "12.50", "note": ""})
```
