# Bill-spliter

**简体中文** · [English](README.en.md)

**爱拼拼**是一款可自托管的多人分账应用。一次露营可以有多张小票：营地费四人均分，皮划艇按使用时间分摊，帐篷按入住人分组，超市优惠券只抵扣那张小票的消费。最后，每个人都能看到自己的明细和应付金额。

[快速开始](#快速开始) · [Actions 与 Unraid 自动更新](docs/unraid.md) · [本地开发](#本地开发) · [识别配置](#识别配置) · [Excel 模板](frontend/public/bill-template.xlsx) · [问题反馈](https://github.com/Stars-world/Bill-spliter/issues)

![爱拼拼示例账单：营地租赁、拆分的帐篷费用和四人分配汇总](docs/preview.png)

## 功能

- **按小票记账**：一个账本可包含多张账单，分别显示小计。可手动录入、导入 Excel，或批量上传小票图片。
- **多人协作**：几台设备打开同一账本，在编辑页共享未保存的修改。任意一人可保存当前共享草稿。
- **逐项分配**：轻点人名单选，长按人名后左右滑动可批量选中或取消。多件商品可拆分并单独命名，点组名可再改，分组金额由系统计算。支持均分、按份数和自定义金额，拖动气泡即可交换金额或份数。自定义分配时，可把成员金额拖回「剩余金额」再分配。
- **折扣与退款**：折扣和实付双向换算。整单优惠券按同一账单内每人的消费占比分摊，也可手动指定减免额。
- **识别与校对**：实时显示识别结果，按原顺序核对不确定的条目。离开页面后任务仍在服务器运行，可从历史记录继续校对。
- **结果清单**：按成员筛选明细，导出一张宽 2160 像素的 PNG 长图。手机上[长按图片保存或分享](docs/sharing.md)，电脑上右键另存为。

手动分账、Excel 解析和导出都不需要模型密钥。应用界面为简体中文，金额以人民币显示。

## 快速开始

安装 [Docker](https://docs.docker.com/get-started/get-docker/) 和 Git，在终端执行：

```sh
git clone https://github.com/Stars-world/Bill-spliter.git
cd Bill-spliter
docker build -t bill-spliter:local .
docker volume create bill-spliter-data
docker run -d --name bill-spliter --restart unless-stopped -p 127.0.0.1:8769:8769 -v bill-spliter-data:/app/data bill-spliter:local
```

打开 [http://127.0.0.1:8769](http://127.0.0.1:8769)。查看启动日志：`docker logs -f bill-spliter`。端口已被占用时，可将映射改成 `-p 127.0.0.1:8770:8769`，再访问 8770 端口。

### 先试试教程

打开首页列表最下方带「教程」标签的「周末野餐」。点击空白处翻页，也可以点高亮按钮体验功能，预览窗口不保存修改。跟着手势练习长按滑选、交换和合并金额。小票在浏览器内模拟识别，不需要模型密钥。每个标签页独立练习，退出或刷新会重置，不影响示例和正式账单。引导文字使用[小赖字体的简体子集](frontend/public/xiaolai-OFL.txt)。

### 试试示例账单

1. 打开「海边露营计划」。第一项「营地使用费」特意留作待分配，点选四个人，每人应付 ¥25.00。
2. 查看「双人帐篷」的两个分组，再看「烧烤采购」中的满减券。它不会抵扣其他账单的费用。
3. 点击「结果清单」并选择「保存」。点选成员切换明细的显隐，再点击「导出图片」，图片里只保留选中的成员。

> [!IMPORTANT]
> **应用没有内置登录或账单访问隔离。** 默认端口映射只允许本机访问。若改为 `-p 8769:8769`，所有能连到服务的人都可以查看和修改账单、查看小票、使用已配置的模型额度。请只在可信网络内使用，或在反向代理层配置身份认证和 HTTPS。

## 本地开发

需要 Python 3.12、[uv](https://docs.astral.sh/uv/)、Node.js 22.12+ 或 24。后端图片处理使用项目依赖中的 Pillow，无需额外安装系统工具。

在仓库根目录执行：

```sh
uv sync --locked
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked server.py --host 127.0.0.1 --port 8769
```

再次启动只需最后一行。开发前端时保留后端进程，在另一终端执行 `npm --prefix frontend run dev`。Vite 会将 `/api` 转发到本机 8769 端口。直接由后端提供网页时，修改前端后需重新构建。

## 识别配置

此步骤可选。将 [config/recognition.example.toml](config/recognition.example.toml) 复制为 `config/recognition.toml`，按服务商要求填写，不要覆盖已有配置。

| 字段 | 用途 |
| --- | --- |
| `endpoint` | 支持 Chat Completions 的 HTTPS 地址，以 `/v1` 或 `/v1/chat/completions` 结尾 |
| `chat_model` | 网页小票识别与 Excel 核对使用的模型。图片识别需要支持图像输入和流式输出 |
| `ocr_model` | 旧版逐图识别接口 `POST /api/recognize` 使用的模型 |
| `api_key` | 服务端密钥，仅保存在本机配置中，不要提交到 Git |

使用 Docker 时，先准备好文件，再将以下选项加在 `docker run` 的镜像名之前。已有容器需要保留原数据卷并重建容器才能添加挂载。

```sh
--mount "type=bind,source=${PWD}/config/recognition.toml,target=/app/config/recognition.toml,readonly"
```

网页选图时先在浏览器逐张缩小大图（长边最多 1728、短边最多 1296 像素）。点击「开始识别」才会整批上传，由服务器复核并发给配置的模型服务。合规小图保留原文件；浏览器无法缩小或处理后文件更大时，上传限额内的原图由服务器处理。详见[识别说明](docs/recognition.md)。

启用 Excel 核对时，只发送条目序号和前六列文本，不发送成员列或工作簿原文件。多图上传时，反向代理请求体上限建议至少为 33 MiB，并关闭 SSE 和 NDJSON 响应缓冲。

## 草稿与数据

| 位置 | 保存内容 |
| --- | --- |
| 浏览器 `localStorage` | 本机恢复用的草稿副本及未提交的新条目，按站点保存 |
| 浏览器标签页内存 | 结果清单 PNG 和预览分片，合计最多 32 MiB；刷新或关闭页面后清空 |
| 服务进程内存 | 在线共享草稿和各处修改时间。最后一个编辑端退出后释放；异常断线有短暂保留期。不是数据库备份 |
| `data/bills.sqlite3` | 已保存的账单、常用成员、识别历史、缩略图和模型输入图。Docker 中位于 `/app/data` |
| `config/recognition.toml` | 后端按请求读取的私有配置，不打包进镜像 |

- **同步**：连接同一服务打开同一账本即可。点选参与人、确认编辑等操作会自动同步，不直播正在输入的文字。弹窗编辑期间暂缓应用外部修改，关闭或提交后合并。顶部出现「同步中断」时本机仍可编辑，恢复网络后自动重连。
- **冲突**：不同条目、组名、勾选不同参与人等尽量合并。改到同一处按服务器校准后的操作时间取较新值，相同时间以后到为准。价格、数量和折扣视作一组；同一分组的整套分配方案不拆开拼接。时钟校准只能缩小偏差，不能精确还原极短时间内的先后。
- **保存与退出**：「保存」将此刻服务端已收到的合并结果写入数据库，之后到达的改动属于下一轮草稿。「丢弃」只清除本机副本并退出，不撤回别人已经收到的改动。关闭或刷新不会自动提交。重开时优先加入当前共享草稿；没有共享改动且数据库版本未变时自动恢复本机草稿。
- **导入**：识别任务、校对记录和确认导入直接写入服务器，不会顺带保存其他人的草稿。导入后执行「撤销」是新的共享修改，需再次保存。
- **备份与升级**：每个数据库只运行一个主服务进程。备份前等待识别结束、停止服务并复制整个数据目录。升级时复用原数据卷；旧部署若使用 `split-bill-data`，请继续挂载该卷，不要换成新的空卷。

<details>
<summary>环境变量、目录挂载和备用构建参数</summary>

| 环境变量 | 用途 |
| --- | --- |
| `BILL_DB` | 自定义 SQLite 文件路径，容器内应指向持久化目录 |
| `BILL_RECOGNITION_CONFIG` | 自定义后端配置文件路径 |
| `BILL_NO_EXAMPLES` | 首次建库前设为 `1` 可跳过示例账单 |

要使用已有的本地数据目录，请用 `--mount "type=bind,source=${PWD}/data,target=/app/data"` 替换命名卷参数。容器默认以 UID/GID `10001:10001` 运行，需有数据目录读写权限和配置文件读取权限。在 Linux 上也可用 `--user UID:GID` 指定合适的账户。

Docker Hub 不可用时，可替换基础镜像来源。首次构建仍需访问 ghcr.io、Debian、npm 和 PyPI。

```sh
docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim --build-arg PYTHON_IMAGE=public.ecr.aws/docker/library/python:3.12-slim-bookworm -t bill-spliter:local .
```

</details>

## 项目结构与文档

| 路径 | 内容 |
| --- | --- |
| [frontend/](frontend/) | React、TypeScript、Vite，包含编辑器、导入校对和图片导出 |
| [backend/](backend/) | FastAPI、SQLite、分账计算、Excel 解析和识别任务 |
| [server.py](server.py) · [Dockerfile](Dockerfile) | 本地启动入口和多阶段容器构建 |
| [Excel 与计算规则](docs/excel.md) | 模板格式、优惠券、金额精度与分摊尾差 |
| [识别服务接口](docs/recognition.md) | 模型配置、流式事件、历史记录、HTTP 与 Python 独立调用 |

## 反馈与贡献

欢迎提交 [Issue](https://github.com/Stars-world/Bill-spliter/issues) 或 Pull Request。报告分账问题时，请附脱敏后的最小示例、预期金额和实际金额；请勿上传真实小票、数据库或 API 密钥。
