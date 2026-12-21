# Bill-spliter

[简体中文](README.md) · **English**

**爱拼拼** is a self-hosted app for splitting shared expenses. On a camping trip, four friends can split the campsite equally, pay for kayaks by the hour, share tents in pairs, and apply a grocery coupon only to the grocery receipt. Each person gets an itemized breakdown of what they owe.

[Quick start](#quick-start) · [Local development](#local-development) · [Receipt recognition](#receipt-recognition) · [Excel template](frontend/public/bill-template.xlsx) · [Report an issue](https://github.com/Stars-world/Bill-spliter/issues)

![The camping demo in 爱拼拼, showing equipment rentals, two tent groups, and a summary for four people](docs/preview.png)

## Features

- **Multiple receipts per bill.** Enter items manually, import an Excel workbook, or upload receipt photos. Each receipt has its own subtotal.
- **Item-level splits.** Pick the participants for each item and split equally, by weight, or by exact amounts. Divide a quantity into groups and drag bubbles to swap amounts or weights.
- **Discounts and refunds.** Edit the discount or final price to recalculate the other. Allocate coupons in proportion to each person's spending on the same receipt, or enter individual discounts.
- **Receipt review.** Watch items appear as recognition streams in. Review uncertain items in their original order. Jobs continue on the server after you leave the page and can be reopened from history.
- **Shareable results.** Filter the breakdown by person and export a single 2160-pixel-wide PNG. Compatible mobile browsers can also share the image through the system share sheet.

Manual entry, Excel parsing, and image export work without a model API key. The app interface is in Simplified Chinese and displays amounts in Chinese yuan (CNY).

## Quick start

Install [Docker](https://docs.docker.com/get-started/get-docker/) and Git, then run:

```sh
git clone https://github.com/Stars-world/Bill-spliter.git
cd Bill-spliter
docker build -t bill-spliter:local .
docker volume create bill-spliter-data
docker run -d --name bill-spliter --restart unless-stopped -p 127.0.0.1:8769:8769 -v bill-spliter-data:/app/data bill-spliter:local
```

Open [http://127.0.0.1:8769](http://127.0.0.1:8769). Check startup logs with `docker logs -f bill-spliter`. If port 8769 is busy, use `-p 127.0.0.1:8770:8769` and open port 8770 instead.

### Try the demo

1. Open **海边露营计划** (seaside camping). The first item, **营地使用费** (campsite fee), is intentionally unassigned. Select all four people to split the discounted ¥100.00 into ¥25.00 each.
2. Inspect the two groups under **双人帐篷** (two-person tents) and the coupon under **烧烤采购** (barbecue groceries). The coupon does not affect the other receipts.
3. Click **结果清单** (results), then **保存** (save). Toggle names to show or hide individual breakdowns. **导出图片** (export image) includes only the selected people.

> [!IMPORTANT]
> **There is no built-in authentication or per-bill access control.** The default port mapping only allows access from the host. With `-p 8769:8769`, anyone who can reach the service can read and edit all bills, see receipt images, and use the configured model quota. Use a trusted network or put the app behind an authenticated HTTPS reverse proxy.

## Local development

Use Python 3.12, [uv](https://docs.astral.sh/uv/), and Node.js 22.12+ or 24. Processing large receipt images requires FFmpeg with MJPEG support, which is included in the Docker image.

From the repository root:

```sh
uv sync --locked
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked server.py --host 127.0.0.1 --port 8769
```

For subsequent starts, run only the last command. For frontend development, leave the backend running and run `npm --prefix frontend run dev` in another terminal. Vite proxies `/api` to port 8769 on the same machine. Rebuild the frontend after changes when serving the compiled app directly from the backend.

## Receipt recognition

This step is optional. Copy [config/recognition.example.toml](config/recognition.example.toml) to `config/recognition.toml` and fill in the values for your provider. Keep any existing configuration.

| Field | Purpose |
| --- | --- |
| `endpoint` | HTTPS Chat Completions endpoint ending in `/v1` or `/v1/chat/completions` |
| `chat_model` | Web receipt recognition and Excel review. Receipt recognition requires image input and streaming output |
| `ocr_model` | Legacy single-image endpoint, `POST /api/recognize` |
| `api_key` | Server-side secret. Keep it in the local configuration file and out of Git |

For Docker, create the file first, then add this option before the image name in the `docker run` command. For an existing deployment, recreate the container with the original data volume and the new mount.

```sh
--mount "type=bind,source=${PWD}/config/recognition.toml,target=/app/config/recognition.toml,readonly"
```

Recognition sends the selected images to your provider. Optional Excel review sends row numbers and the first six text columns, not the member columns or the workbook itself. For multi-image uploads, allow at least 33 MiB per request in your reverse proxy and disable response buffering for SSE and NDJSON.

## Drafts and storage

| Location | Contents |
| --- | --- |
| Browser `localStorage` | Editor drafts for this browser and origin. They do not sync across devices, domains, or ports |
| `data/bills.sqlite3` | Saved bills, frequent participants, recognition history, thumbnails, and images sent to the model. The Docker data directory is `/app/data` |
| `config/recognition.toml` | Private configuration read by the backend on each request and excluded from the image |

- **Editing:** When leaving the editor, save the whole bill, discard local edits, or click × to keep editing. Refreshing or closing the tab does not submit changes. A draft is restored only if the server version still matches its base version. Otherwise the latest server copy opens.
- **Imports:** Recognition jobs, review changes, and confirmed imports are persisted on the server. Undoing an import in the editor creates a new local change that must be saved.
- **Backups and upgrades:** Run only one server process per database. Wait for active jobs to finish, stop the service, and copy the entire data directory. Reuse the same volume when upgrading. If an earlier deployment uses `split-bill-data`, keep mounting that volume instead of creating an empty one.

<details>
<summary>Environment variables, bind mounts, and alternative base images</summary>

| Variable | Purpose |
| --- | --- |
| `BILL_DB` | Override the SQLite file path. Use a persistent location inside containers |
| `BILL_RECOGNITION_CONFIG` | Override the backend configuration file path |
| `BILL_NO_EXAMPLES` | Set to `1` before the first database initialization to skip the demo bill |

To use an existing local data directory, replace the named volume option with `--mount "type=bind,source=${PWD}/data,target=/app/data"`. The container runs as UID/GID `10001:10001` by default. It needs read/write access to the data directory and read access to the configuration file. On Linux, use `--user UID:GID` to choose a suitable account if necessary.

If Docker Hub is unavailable, you can override the base image sources. The initial build still requires access to ghcr.io, Debian, npm, and PyPI.

```sh
docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim --build-arg PYTHON_IMAGE=public.ecr.aws/docker/library/python:3.12-slim-bookworm -t bill-spliter:local .
```

</details>

## Project layout and documentation

| Path | Contents |
| --- | --- |
| [frontend/](frontend/) | React, TypeScript, and Vite: editor, import review, and PNG export |
| [backend/](backend/) | FastAPI, SQLite, bill calculations, Excel parsing, and recognition jobs |
| [server.py](server.py) · [Dockerfile](Dockerfile) | Local entry point and multi-stage Docker build |
| [Excel and calculation rules](docs/excel.md) (Chinese) | Template format, coupons, precision, and rounding |
| [Recognition API](docs/recognition.md) (Chinese) | Provider settings, streaming events, job history, and standalone HTTP and Python usage |

## Feedback and contributions

[Issues](https://github.com/Stars-world/Bill-spliter/issues) and pull requests are welcome. For calculation issues, include a minimal anonymized example with the expected and actual amounts. Please do not attach real receipts, databases, or API keys.
