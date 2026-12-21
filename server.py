import argparse

import uvicorn

from backend.server import STATIC_DIR, app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="爱拼拼")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8769)
    args = parser.parse_args()
    if not (STATIC_DIR / "index.html").is_file():
        parser.error("请先执行 npm --prefix frontend ci 和 npm --prefix frontend run build")
    uvicorn.run(app, host=args.host, port=args.port)
