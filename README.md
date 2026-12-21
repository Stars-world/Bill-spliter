# 爱拼拼 · Split Bill

爱拼拼是可自托管的多人分账应用。一次旅行可以建一张账单，再把不同商家或不同日期的小票分成多个账目。每个条目单独选人，右侧汇总实时显示每个人应付的金额。手机上可以从底栏打开汇总。

- 手动记账、从 Excel 导入，或上传多张小票进行流式识别。识别结果可逐项校对，确认导入后才写入账单。
- 支持均分、按份数分配、自定义金额，以及多件商品分组拆分和组合。优惠券可按同一账目内的消费比例或指定金额分摊。
- 在「结果清单」里点选需要展示的成员，再导出一张宽 2160 像素的 PNG 长图。

应用采用 React、TypeScript、FastAPI 和 SQLite。手动分账、Excel 解析和导出均可离线使用。图片识别和 Excel 模型核对需要另行配置兼容 Chat Completions 的服务。

## Docker 部署

在仓库根目录执行以下命令。首次构建需要访问基础镜像仓库、Debian、npm 和 PyPI。

```sh
docker build -t split-bill:local .
docker volume create split-bill-data
docker run -d --name split-bill --restart unless-stopped -p 127.0.0.1:8769:8769 -v split-bill-data:/app/data split-bill:local
```

打开 [http://127.0.0.1:8769](http://127.0.0.1:8769)。使用 `docker logs -f split-bill` 查看日志。镜像内含编译后的网页、Python 运行环境和 FFmpeg。镜像更新后，用相同的数据卷重建容器即可继续使用原账单。

如果本机已运行开发服务，可将宿主机端口改为 `-p 127.0.0.1:8770:8769`，浏览器改用 8770 端口。测试容器请使用独立数据卷，不要让两个服务同时写入同一个数据库。

无法访问 Docker Hub 时，可用以下命令替换上面的构建命令，通过 `NODE_IMAGE` 和 `PYTHON_IMAGE` 指定基础镜像来源。构建仍需访问 `ghcr.io` 获取 uv。

```sh
docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim --build-arg PYTHON_IMAGE=mirror.gcr.io/library/python:3.12-slim-bookworm -t split-bill:local .
```

需要局域网访问时，把端口映射改成 `-p 8769:8769`。**所有能访问服务的人都能查看和修改全部账单、查看小票并使用已配置的模型额度。** 请限制在可信网络内，或在反向代理层配置身份认证。代理需支持流式响应，关闭 SSE 和 NDJSON 响应缓冲，并为多图上传预留至少 33 MiB 请求体空间。

### 使用已有数据库或启用模型

命名卷适用于新实例。迁移已有实例时，先停止原服务，备份整个 `data/`，再将该目录挂载到 `/app/data`。容器进程使用 UID/GID `10001:10001`，需要对数据目录及数据库文件有读写权限。使用 Linux 宿主机时可通过 `--user UID:GID` 指定有相应权限的账户。

在仓库根目录准备 `data/` 和 `config/recognition.toml` 后，可用以下命令启动。该命令和上面的命名卷命令任选其一。仅使用本地功能时可省略第二个 `--mount`。

```sh
docker run -d --name split-bill --restart unless-stopped -p 127.0.0.1:8769:8769 --mount "type=bind,source=${PWD}/data,target=/app/data" --mount "type=bind,source=${PWD}/config/recognition.toml,target=/app/config/recognition.toml,readonly" split-bill:local
```

## 本地运行

准备 Python 3.12、[uv](https://docs.astral.sh/uv/)、Node.js 22.12+ 或 24。要使用大图识别，请将支持 MJPEG 的 FFmpeg 加入服务进程的 `PATH`。

```sh
uv sync --locked
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked server.py --host 127.0.0.1 --port 8769
```

再次启动只需执行最后一条命令。需要监听所有 IPv4 地址时使用 `--host 0.0.0.0`。修改前端源码后重新构建即可。开发时也可另开终端执行 `npm --prefix frontend run dev`，Vite 将 `/api` 转发到本机 8769 端口。

## 数据与配置

| 位置 | 用途 |
| --- | --- |
| `data/bills.sqlite3` | 账单、常用成员、识别历史、缩略图和模型输入图。首次启动自动建库 |
| `data/backups/` | 可选的本地备份存放位置。建议另存一份到其他设备 |
| `config/recognition.toml` | 仅由后端读取的模型地址、模型名和密钥。首次配置时复制[配置示例](config/recognition.example.toml)并填写实际值 |

| 环境变量 | 用法 |
| --- | --- |
| `BILL_DB` | 覆盖 SQLite 文件路径，容器内应指向持久化目录 |
| `BILL_RECOGNITION_CONFIG` | 覆盖后端 TOML 文件路径。服务每次请求时读取 |
| `BILL_NO_EXAMPLES` | 首次建库前设为 `1` 可从空库开始。默认只创建「海边露营计划」一张示例账单，常用成员为空 |

示例仅第一项「营地使用费」待分配。点选参与人即可均分，再打开「结果清单」筛选成员并导出图片。其他条目展示按份数分配、自定义金额、分组拆分、折扣、退款和两种优惠券分摊方式。示例人物仅属于该账单，删除示例后重启不会重新生成。

每个 SQLite 库同时只运行一个主服务进程。备份或恢复前请等待识别结束、停止服务，再复制数据库及同目录的 SQLite 附属文件。启动后核对账单和识别历史。服务重启时会把未完成的识别标记为失败。

图片识别会将选中的小票发给配置的服务。启用 Excel 核对时，后端发送条目序号和前六列文本，成员列和工作簿保留在本地。请妥善保管包含图片和个人信息的数据库及备份。

## 项目结构

```text
backend/                 FastAPI、金额计算、导入和识别服务
  prompts/               三种识别与核对提示词
frontend/                Vite 工程和 npm 锁文件
  src/                   React 组件、交互和样式
  public/                品牌图标、插图和 Excel 模板
config/                  可公开的配置示例和本地私有配置
data/                    首次启动生成的本地数据目录
docs/                    文件格式、计算规则及接口文档
server.py                主服务启动入口
pyproject.toml, uv.lock   Python 依赖及锁定版本
Dockerfile               多阶段镜像构建入口
```

Git 和 Docker 构建上下文均排除数据库、实际模型配置、本地归档、依赖缓存及构建产物。

- [Excel 模板与分账计算规则](docs/excel.md)
- [模型配置、识别历史、独立 HTTP 接口与 Python 调用](docs/recognition.md)
