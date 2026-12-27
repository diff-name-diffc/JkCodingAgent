"""无需模型凭据的真实 Chrome/browser-use 手动浏览集成回归。"""

import asyncio
import functools
import http.server
import json
import os
import sys
import threading
from pathlib import Path

import bootstrap  # noqa: F401
import pytest
import pytest_asyncio
from runtime import BrowserRuntime

SIDECAR_DIR = Path(__file__).parent


@pytest.fixture
def site(tmp_path):
    (tmp_path / "index.html").write_text(
        '<html><body><h1>Browser fixture</h1><a href="/next.html">Next</a></body></html>',
        encoding="utf-8",
    )
    (tmp_path / "next.html").write_text("<html><body><h1>Next page</h1></body></html>")
    handler = functools.partial(
        http.server.SimpleHTTPRequestHandler, directory=str(tmp_path)
    )
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()
    thread.join()


@pytest_asyncio.fixture
async def runtime(tmp_path):
    events = []
    instance = BrowserRuntime("test-session", events.append)
    await instance.start(
        {
            "userDataDir": str(tmp_path / "profile"),
            "headless": True,
            "locale": "en-US",
            "timezone": "UTC",
        }
    )
    yield instance
    await instance.close()


async def evaluate(runtime, expression):
    session = await runtime.browser.get_or_create_cdp_session(focus=False)
    result = await session.cdp_client.send.Runtime.evaluate(
        params={"expression": expression, "returnByValue": True},
        session_id=session.session_id,
    )
    return result["result"].get("value")


@pytest.mark.asyncio
async def test_manual_navigation_screenshot_and_close(runtime, site):
    first = f"{site}/index.html"
    second = f"{site}/next.html"
    assert (await runtime.manual("open_url", {"url": first}))["url"] == first
    assert (await runtime.manual("open_url", {"url": second}))["url"] == second
    assert (await runtime.manual("back", {}))["url"] == first
    assert (await runtime.manual("reload", {}))["state"] == "ready"
    assert (await runtime.screenshot())["data"].startswith("data:image/jpeg;base64,")
    assert (await runtime.close())["state"] == "closed"


@pytest.mark.asyncio
async def test_manual_confirmation_is_dismissed(runtime, site):
    await runtime.manual("open_url", {"url": f"{site}/index.html"})
    assert (
        await asyncio.wait_for(evaluate(runtime, "confirm('manual')"), timeout=10)
        is False
    )


@pytest.mark.asyncio
async def test_jsonl_driver_with_real_browser(tmp_path, site):
    command = [sys.executable, "-u", str(SIDECAR_DIR / "driver.py")]
    stderr_path = tmp_path / "driver-stderr.log"
    with stderr_path.open("wb") as stderr:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=stderr,
            env={**os.environ, "JKC_BROWSER_SESSION_ID": "protocol-test"},
        )

        async def call(method, params):
            process.stdin.write(
                (
                    json.dumps({"id": method, "method": method, "params": params})
                    + "\n"
                ).encode()
            )
            await process.stdin.drain()
            while line := await asyncio.wait_for(
                process.stdout.readline(), timeout=120
            ):
                message = json.loads(line)
                if message.get("id") == method:
                    assert message["ok"], message
                    return message["result"]
            raise AssertionError("sidecar 未返回响应即退出")

        try:
            started = await call(
                "start", {"userDataDir": str(tmp_path / "protocol-profile")}
            )
            assert (
                started["sessionId"] == "protocol-test" and started["state"] == "ready"
            )
            page_url = f"{site}/index.html"
            navigated = await call("open_url", {"url": page_url})
            assert navigated["url"] == page_url
            assert (await call("screenshot", {}))["data"].startswith(
                "data:image/jpeg;base64,"
            )
            assert (
                await call(
                    "set_preview",
                    {
                        "revision": 1,
                        "observers": [
                            {"observerId": "protocol-viewer", "leaseMs": 8000}
                        ],
                    },
                )
            )["accepted"]
            async with asyncio.timeout(5):
                while True:
                    frame = json.loads(await process.stdout.readline())
                    if frame.get("event") == "frame":
                        break
            assert frame["sessionId"] == "protocol-test"
            assert "runId" not in frame and "toolCallId" not in frame
            assert frame["sequence"] >= 1 and frame["capturedAt"] > 0
            assert frame["url"] == page_url
            await call("set_preview", {"revision": 2, "observers": []})
            assert not (await call("set_preview", {"revision": 1, "observers": []}))[
                "accepted"
            ]
            assert (await call("close", {}))["state"] == "closed"
        finally:
            process.stdin.close()
            await asyncio.wait_for(process.wait(), timeout=15)
        assert process.returncode == 0, stderr_path.read_text()
