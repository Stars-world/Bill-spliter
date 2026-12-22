# Bill-spliter

[简体中文](README.md) · **English**

**爱拼拼** is a self-hosted app for splitting shared expenses. On a camping trip, four friends can split the campsite equally, pay for kayaks by the hour, share tents in pairs, and apply a grocery coupon only to the grocery receipt. Each person gets an itemized breakdown of what they owe.

[Quick start](#quick-start) · [Actions and Unraid updates](docs/unraid.md) · [Local development](#local-development) · [Receipt recognition](#receipt-recognition) · [Excel template](frontend/public/bill-template.xlsx) · [Report an issue](https://github.com/Stars-world/Bill-spliter/issues)

![The camping demo in 爱拼拼, showing equipment rentals, two tent groups, and a summary for four people](docs/preview.png)

## Features

- **Multiple receipts per bill.** Enter items manually, import an Excel workbook, or upload receipt photos. Each receipt has its own subtotal.
- **Shared editing.** Open the same bill on multiple devices to work together. Any editor can save the shared draft.
- **Item-level splits.** Tap a name or press and hold, then swipe horizontally to select or deselect several people. Split equally, by weight, or by exact amounts. Tap a group to rename it; group amounts are calculated automatically. Drag bubbles to swap amounts or weights. When assigning exact amounts, drag a member’s amount back to the remaining balance to reassign it.
- **Discounts and refunds.** Edit the discount or final price to recalculate the other. Allocate coupons in proportion to each person's spending on the same receipt, or enter individual discounts.
- **Receipt review.** Watch items appear as recognition streams in. Review uncertain items in their original order. Jobs continue on the server after you leave the page and can be reopened from history.
- **Shareable results.** Filter the breakdown by person and export a single 2160-pixel-wide PNG. Press and hold the image on mobile to save or share it, or right-click to save it on desktop.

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

### Take the guided tour

Open **周末野餐** (weekend picnic), marked **教程** at the bottom of the bill list. Tap a blank area to advance or try a highlighted control. Preview dialogs don’t save changes. Follow the gestures to practice pressing and swiping across names, swapping amounts and merging bubbles. The tour simulates recognition without a model key. Each tab has its own in-memory practice bill. Leaving the tour or refreshing resets it without touching the demo or real bills. The guide uses a [subset of Xiaolai](frontend/public/xiaolai-OFL.txt).

### Try the demo

1. Open **海边露营计划** (seaside camping). The first item, **营地使用费** (campsite fee), is intentionally unassigned. Select all four people to split the discounted ¥100.00 into ¥25.00 each.
2. Inspect the two groups under **双人帐篷** (two-person tents) and the coupon under **烧烤采购** (barbecue groceries). The coupon does not affect the other receipts.
3. Click **结果清单** (results), then **保存** (save). Toggle names to show or hide individual breakdowns. **导出图片** (export image) includes only the selected people.

> [!IMPORTANT]
> **There is no built-in authentication or per-bill access control.** The default port mapping only allows access from the host. With `-p 8769:8769`, anyone who can reach the service can read and edit all bills, see receipt images, and use the configured model quota. Use a trusted network or put the app behind an authenticated HTTPS reverse proxy.

## Local development

Use Python 3.12, [uv](https://docs.astral.sh/uv/), and Node.js 22.12+ or 24. The backend uses Pillow, included in the Python dependencies, for image processing.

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

The browser downsizes large receipts one at a time (up to 1728 pixels on the long side and 1296 on the short side). Clicking **开始识别** uploads the batch for server validation and recognition by your configured provider. Small images are uploaded unchanged. If resizing fails or increases the file size, the server can process the original within the upload limits.

Optional Excel review sends row numbers and the first six text columns, not the member columns or the workbook itself. For multi-image uploads, allow at least 33 MiB per request in your reverse proxy and disable response buffering for SSE and NDJSON.

## Drafts and storage

| Location | Contents |
| --- | --- |
| Browser `localStorage` | A local recovery copy and unfinished new item for this browser and origin |
| Browser tab memory | Exported PNGs and preview strips, up to 32 MiB in total. Cleared on reload or tab close. |
| Server memory | Shared drafts and timestamps while editors are connected, with a short timeout for lost connections |
| `data/bills.sqlite3` | Saved bills, frequent participants, recognition history, thumbnails, and images sent to the model. The Docker data directory is `/app/data` |
| `config/recognition.toml` | Private configuration read by the backend on each request and excluded from the image |

- **Sync:** Open the same bill on the same server. Confirmed edits and participant toggles sync, not keystrokes. Incoming changes wait for edit dialogs to close. The editor retries after disconnection. Independent changes merge; conflicting edits use the newer server-calibrated action time, with arrival order breaking ties. Pricing fields and complete allocation plans are kept together. Clock correction is approximate.
- **Saving:** Save commits the merged changes received so far. Later edits start a new draft. Discard exits and clears the local copy without rolling back other editors. Refreshing or closing does not save. An active shared draft takes priority; otherwise the local draft is restored only if the server version still matches.
- **Imports:** Recognition jobs, review changes, and confirmed imports persist separately. Undoing an import creates a new shared change that must be saved.
- **Mobile sharing:** If the browser's image menu has no share option, use the download icon to save the complete PNG and send it from your chat app. See [instructions](docs/sharing.md) (Chinese).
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
