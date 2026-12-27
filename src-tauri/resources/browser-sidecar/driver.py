"""JSONL 协议入口；stdout 只用于协议，第三方日志全部发 stderr。"""

import asyncio
import json
import os
import sys

protocol_stdout = sys.stdout
sys.stdout = sys.stderr

import bootstrap  # noqa: F401
from diagnostics import exception_diagnostic
from runtime import BrowserRuntime


def write(value):
    protocol_stdout.write(json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n")
    protocol_stdout.flush()


async def main():
    runtime = BrowserRuntime(os.environ.get("JKC_BROWSER_SESSION_ID", "browser"), write)
    jobs = set()

    async def handle(request):
        request_id = request.get("id")
        try:
            method = request["method"]
            params = request.get("params") or {}
            if not isinstance(params, dict):
                raise TypeError("params 必须是 JSON 对象")
            if method == "start":
                result = await runtime.start(params)
            elif method == "close":
                result = await runtime.close()
            elif method == "status":
                result = runtime.status()
            elif method == "set_preview":
                result = runtime.set_preview(params)
            elif method == "screenshot":
                result = await runtime.screenshot()
            else:
                result = await runtime.manual(method, params)
            write({"id": request_id, "ok": True, "result": result})
        except Exception as error:  # noqa: BLE001 — JSONL 协议边界须回执所有处理异常，保持会话存活
            write(
                {
                    "id": request_id,
                    "ok": False,
                    "error": exception_diagnostic(error),
                    "errorType": type(error).__name__,
                }
            )

    reader = asyncio.StreamReader(limit=2 * 1024 * 1024)
    protocol = asyncio.StreamReaderProtocol(reader)
    transport, _ = await asyncio.get_running_loop().connect_read_pipe(
        lambda: protocol, sys.stdin
    )
    try:
        while True:
            try:
                line = await reader.readline()
            except ValueError:
                write(
                    {"id": None, "ok": False, "error": "请求行超过 2 MiB 上限，已丢弃"}
                )
                continue
            if not line:
                break
            try:
                request = json.loads(line)
                if not isinstance(request, dict):
                    raise TypeError("请求必须是 JSON 对象")
            except (TypeError, ValueError, UnicodeDecodeError) as error:
                write({"id": None, "ok": False, "error": str(error)})
                continue
            job = asyncio.create_task(handle(request))
            jobs.add(job)
            job.add_done_callback(jobs.discard)
    finally:
        transport.close()
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        await runtime.close()


if __name__ == "__main__":
    asyncio.run(main())
