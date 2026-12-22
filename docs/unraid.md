# 用 GitHub Actions 发布，在 Unraid 上自动更新

GitHub 负责构建和发布。Unraid 只需下载镜像、用新镜像重建原服务，不需要克隆仓库、安装构建工具或向公网开放管理端口。以下命令在 Unraid 的 Terminal 中用 Bash 执行，适用于 x86-64。

## 1. 在 GitHub 发布镜像

1. 将 [工作流](../.github/workflows/image.yml) 和代码一起提交并推送到默认分支 `main`。仓库的 **Settings → Actions → General** 须允许使用 Actions、GitHub 托管的 Linux runner 和工作流引用的 `actions/checkout`、`docker/*`。私有仓库还需可用的 Actions 额度。
2. **自动发布**：推送到 `main`（含合并 PR）即触发。**手动发布**：打开 **Actions → Publish Docker image → Run workflow**，选择 `main` 并运行。其他分支会跳过；看不到按钮时先检查工作流是否已在默认分支、当前账号是否有写权限。
3. 打开运行日志，确认构建和更新 `latest` 成功，再到仓库或账号主页的 **Packages → bill-spliter** 核对标签。只把文件放在本地不会发布镜像。

工作流用仓库根目录的 [Dockerfile](../Dockerfile) 构建 `linux/amd64`，复用 GitHub Actions 构建缓存。登录 GitHub Container Registry（GHCR）使用 GitHub 自动生成的短期 `GITHUB_TOKEN`，仅申请 `contents: read` 和 `packages: write`。**不用创建发布令牌，不要上传模型密钥、数据库或 Unraid 登录信息。** 如果同名包早已存在且发布返回 403，在包的 **Package settings → Manage Actions access** 给当前仓库写权限，并检查组织的包发布策略。

| 镜像 | 用法 |
| --- | --- |
| `ghcr.io/stars-world/bill-spliter:latest` | 跟随主分支的发布版本 |
| `ghcr.io/stars-world/bill-spliter:sha-<完整的 40 位提交 SHA>` | 固定或回退到已发布的提交 |

发布任务串行执行；快速连续推送时，尚未开始的中间任务可能被新的任务替代。先生成提交标签，再核对远端 `main` 的当前提交，避免重跑旧任务覆盖 `latest`。相同提交已有镜像时直接复用；需要重新构建基础镜像或依赖时，请推送新的提交。若只希望手动发布，从工作流删除 `push:` 和其下的 `branches: [main]`，保留 `workflow_dispatch:`。

## 2. 准备 Unraid 与拉取权限

在 **Settings → Docker** 启用 Docker，运行 `docker compose version`。若命令不存在，在 **Apps** 安装 Docker Compose Manager 等提供 Compose v2 命令的插件。使用支持 `up --wait` 和 `--wait-timeout` 的新版 Compose。定时执行还需要从 **Apps** 安装 **User Scripts**。

**仓库的可见性和镜像包的可见性不同。** 首次发布的 GHCR 包默认私有，代码仓库改成公开也要单独检查包设置。

- **公开包**：可匿名拉取，不必登录。在包的 **Package settings → Danger Zone → Change visibility** 操作前确认确实要公开镜像及所有层；公开后不能再转回私有。只想自己使用就保留私有。
- **私有包**：在 GitHub 账号 **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)** 创建限期令牌，只勾 `read:packages`。账号本身须能读取该包，组织启用 SSO 时还要授权 SSO。不要用 Git 密码、仓库全权限令牌或 Actions 的临时令牌。

Unraid 的 `/root` 通常在内存中，直接 `docker login` 可能重启即失效。私有包可用独立的持久化 Docker 配置目录。下面以 **关闭了 Flash/Boot Device 网络共享** 的启动盘为例。先确认该目录不会被导出、挂进容器或同步到不可信备份；若不满足，改用受保护、不对外共享的持久目录，同步替换下方脚本路径。Docker 未配置凭据助手时只对令牌做 Base64 编码，并不加密；启动盘也不一定支持 Unix 权限隔离。

```bash
export DOCKER_CONFIG=/boot/config/bill-spliter-ghcr
mkdir -p "$DOCKER_CONFIG"
read -rp 'GitHub 用户名: ' gh_user
docker login ghcr.io --username "$gh_user"
docker compose version
```

在 `Password:` 提示符粘贴令牌，不会回显。不要写入命令、Compose、仓库或 User Scripts。以后手动更新时，新终端需重新执行第一行 `export`；定时脚本会自行选择该目录。令牌过期时用新令牌重新登录；切换为匿名拉取时可在该配置下执行 `docker logout ghcr.io`。

## 3. 第一次部署或替换本地构建

**已在运行的用户先核对现状，不要直接启动第二套。**

```bash
docker compose ls
docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}'
read -rp '现有容器名: ' current
docker inspect -f 'project={{index .Config.Labels "com.docker.compose.project"}} service={{index .Config.Labels "com.docker.compose.service"}} file={{index .Config.Labels "com.docker.compose.project.config_files"}}' "$current"
docker inspect -f '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' "$current"
```

- **已有 Compose**：在原配置中删掉应用服务的 `build:` 块，将 `image:` 改为 `ghcr.io/stars-world/bill-spliter:latest`。保留原项目名、服务名、容器名、配置文件路径、挂载和端口。下文命令与脚本里的项目名、服务名及路径也用原值。若原项目使用多个 `-f` 文件或额外环境文件，继续按原顺序带上。
- **原来用 Unraid 模板或 docker run**：也可直接在原模板内改镜像，本文的 Compose 脚本则不适用。若要迁到 Compose，先记录挂载和权限，等识别结束、保存账本、停掉旧容器并取消其自动启动，备份整个数据目录与配置，再复用原挂载。不要让两个容器同时打开同一 SQLite 数据库，也不要把已有命名卷误换成空目录。
- **全新部署**：先按下面命令创建目录，再把 [compose.yaml](../deploy/compose.yaml) 单独保存到 `/mnt/user/Docker/Bill-spliter/compose.yaml`。不要在现有安装上照搬目录初始化命令。Compose 文件由 root 定时执行，不能允许不可信用户修改；数据和密钥目录也不要开放给访客。

```bash
base=/mnt/user/Docker/Bill-spliter
mkdir -p "$base"
install -d -m 750 -o 10001 -g 10001 "$base/data"
install -d -m 750 -o root -g 10001 "$base/config"
cd "$base" || exit 1
```

镜像默认使用 UID/GID `10001:10001`。容器要能读写 `data` 及已有数据库，能读 `config` 和配置文件。识别功能可选：复制 [配置示例](../config/recognition.example.toml) 为 `config/recognition.toml`，填写凭据，给组 `10001` 读权限，例如 `chgrp 10001 config/recognition.toml && chmod 640 config/recognition.toml`。不要覆盖已有配置。模板禁用自动创建挂载目录，避免路径拼错时悄悄启用空库。

以下按新模板演示。**旧项目先替换路径、项目名和服务名**，升级前确认没有人编辑或执行识别。

```bash
cd /mnt/user/Docker/Bill-spliter || exit 1
compose=(docker compose -p bill-spliter -f compose.yaml)
service=bill-spliter
"${compose[@]}" config -q &&
  "${compose[@]}" pull "$service" &&
  "${compose[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 120 "$service"
"${compose[@]}" ps
curl -fsS http://127.0.0.1:8769/api/recognitions/active
```

手动更新也用这组命令。新镜像拉取失败时不会执行 `up`；只运行 `pull` 不会替换正在运行的容器，`restart` 也不会切换镜像。`--pull never` 避免启动时再次联网，`--no-deps` 只操作当前服务。健康检查通过后，`ps` 应显示 `healthy`；接口正常且无活跃识别时返回 `{"projects":[]}`。打开 `http://Unraid的局域网IP:8769` 核对原账本、识别历史和挂载。

> 模板使用上海时区，端口直接映射为 `8769:8769`。应用没有内置登录，能连接的人能改账本、查看小票、消耗模型额度。仅在可信网络使用；不要在路由器上直接转发此端口。远程访问用 VPN，或带鉴权且支持流式响应的 HTTPS 反代。

## 4. 让 Unraid 定时拉取并更新

进入 **Settings → User Scripts → Add New Script**，例如命名为 `update-bill-spliter`，编辑脚本并粘贴以下全部内容。先手动运行一次查看日志，确认服务、镜像和目录无误，再选 **Custom**，填写 `17 4 * * *`（每天凌晨 04:17，按 **Unraid 主机** 时区）并应用。不要同时启用另一套容器自动更新器。

```bash
#!/bin/bash
set -euo pipefail

base=/mnt/user/Docker/Bill-spliter
project=bill-spliter
service=bill-spliter
image=ghcr.io/stars-world/bill-spliter:latest
credentials=/boot/config/bill-spliter-ghcr
compose=(docker compose -p "$project" -f "$base/compose.yaml")

exec 9>/var/run/bill-spliter-update.lock
flock -n 9 || { echo '已有更新任务，跳过'; exit 0; }
if [[ -f "$credentials/config.json" ]]; then
  export DOCKER_CONFIG="$credentials"
fi

cd "$base"
configured=$("${compose[@]}" config --images "$service")
if [[ "$configured" != "$image" ]]; then
  echo '未配置预期的 latest 镜像，跳过'
  exit 0
fi
cid=$("${compose[@]}" ps -q --status running "$service")
if [[ -z "$cid" ]]; then
  echo '服务未运行，保持原状。若非主动停止，请核对项目名和服务名'
  exit 0
fi
old=$(docker inspect -f '{{.Image}}' "$cid")
"${compose[@]}" pull "$service"
new=$(docker image inspect -f '{{.Id}}' "$image")
if [[ "$old" == "$new" ]]; then
  echo '已是最新镜像，不重启'
  exit 0
fi

active=$(docker exec "$cid" python -c '
import json, urllib.request
with urllib.request.urlopen("http://127.0.0.1:8769/api/recognitions/active", timeout=5) as response:
    print(len(json.load(response)["projects"]))')
if [[ "$active" != 0 ]]; then
  echo '有正在等待或识别的账单，下次再更新'
  exit 0
fi

docker image tag "$old" bill-spliter:previous
echo "替换镜像：$old -> $new"
"${compose[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 120 "$service"
"${compose[@]}" ps "$service"
echo '更新完成，健康检查已通过'
```

脚本只在运行中的服务与新镜像 ID 不同时才重建。识别检查在拉取**之后**执行，所以本次因任务活跃而跳过时，下次仍会比较实际容器和本地镜像；接口异常或拉取失败会中止。此检查不锁定新提交的识别任务，也无法判断是否有人编辑或上传 Excel，选低峰时段并在长时间协作时暂停计划。容器替换期间会短暂断开连接。

## 5. 检查版本、故障和回退

用第 3 节的 `compose`、`service` 变量，在同一终端执行：

```bash
"${compose[@]}" ps -a "$service"
"${compose[@]}" logs --tail 80 "$service"
cid=$("${compose[@]}" ps -q "$service")
docker inspect -f 'revision={{index .Config.Labels "org.opencontainers.image.revision"}} health={{.State.Health.Status}} image={{.Image}}' "$cid"
```

- **拉取报 denied / unauthorized**：检查包是否公开、令牌有效期和账号对包的读取权限，确认定时任务和终端使用相同的 `DOCKER_CONFIG`。**manifest unknown**：检查发布日志、镜像名和标签是否真的存在。
- **发现只有示例账本**：不要继续写入。检查是否误建第二个项目、`/app/data` 是否指向原目录、是否有 `bills.sqlite3` 和读写权限。不要删除旧卷。
- **更新后不健康**：`--wait` 失败只会报错，不会自动回退。先暂停定时脚本，记录日志。优先把 Compose 的 `image:` 固定到已验证的 `ghcr.io/stars-world/bill-spliter:sha-<完整提交 SHA>`，按第 3 节重新拉取并启动。没有网络时，若上面脚本保留了本地镜像，可改为 `image: bill-spliter:previous`，跳过拉取，只运行 `"${compose[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 120 "$service"`。确认修复后再改回 `latest`、手动更新并恢复定时计划。
- **备份**：定期保存账本，等识别结束后停服务，备份整个 `data` 目录和私有 `config` 到独立受保护的位置，再启动。切换镜像不会回滚数据库。如果新版改变了数据库格式，先留存当前数据，再按需恢复与目标版本匹配的备份。不要在服务运行时只拷贝单个 SQLite 文件，也不要执行 `down -v`。

## 参考

- GitHub：[通过 Actions 发布 Docker 镜像](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images) · [手动触发工作流](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) · [GHCR 权限和登录](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
- Docker：[Compose pull](https://docs.docker.com/reference/cli/docker/compose/pull/) · [Compose up](https://docs.docker.com/reference/cli/docker/compose/up/) · [凭据存储](https://docs.docker.com/reference/cli/docker/login/)
- Unraid：[User Scripts 定时任务](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/managing-and-customizing-containers/) · [保护启动盘](https://docs.unraid.net/unraid-os/system-administration/secure-your-server/secure-your-boot-drive/)
