import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import bootstrap
from diagnostics import exception_diagnostic
import pytest
from dialogs import handle_dialog
from navigation import ManagedSecurityWatchdog

SIDECAR_DIR = Path(__file__).parent


@pytest.mark.asyncio
async def test_dialog_policy_always_rejects_without_accept_window():
    sent = []
    logs = []

    async def send(*, params, session_id):
        sent.append((params["accept"], session_id))
        await asyncio.sleep(0)

    root = SimpleNamespace(
        send=SimpleNamespace(Page=SimpleNamespace(handleJavaScriptDialog=send))
    )
    policy = SimpleNamespace(log=logs.append)
    for kind in ("confirm", "alert", "beforeunload", "prompt"):
        await handle_dialog(root, policy, {"type": kind, "message": "Input?"}, "tab")
    await handle_dialog(root, policy, {"type": "alert", "message": "No tab"}, None)
    assert sent == [(False, "tab")] * 4
    assert len(logs) == 5 and any("缺少 CDP sessionId" in line for line in logs)


def test_dependency_version_mismatch_fails_explicitly(monkeypatch):
    monkeypatch.setattr(bootstrap, "version", lambda package: "0.13.10")
    with pytest.raises(RuntimeError, match=r"0\.13\.11.*0\.13\.10"):
        bootstrap.verify_dependency()


def test_manual_navigation_policy_only_bypasses_upstream_for_file_urls():
    policy = SimpleNamespace()
    for url in ("file:///tmp/a.html", "FILE:///tmp/a.html"):
        assert ManagedSecurityWatchdog._is_url_allowed(policy, url) is True


class DriverProcess:
    def __init__(self, process):
        self.process = process

    async def send_raw(self, payload):
        self.process.stdin.write(payload)
        await self.process.stdin.drain()

    async def read(self):
        line = await asyncio.wait_for(self.process.stdout.readline(), timeout=15)
        assert line, "driver 未返回响应即退出"
        return json.loads(line)

    async def call(self, request_id, method, params):
        await self.send_raw(
            (
                json.dumps({"id": request_id, "method": method, "params": params})
                + "\n"
            ).encode()
        )
        while True:
            message = await self.read()
            if message.get("id") == request_id:
                return message

    async def close(self):
        self.process.stdin.close()
        await asyncio.wait_for(self.process.wait(), timeout=15)


@pytest.mark.asyncio
async def test_driver_rejects_malformed_retired_and_oversized_requests_and_recovers():
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        str(SIDECAR_DIR / "driver.py"),
        cwd=SIDECAR_DIR,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    client = DriverProcess(process)
    try:
        await client.send_raw(b"not-json\n")
        assert (await client.read())["ok"] is False
        await client.send_raw(b"[1,2]\n")
        assert "必须是 JSON 对象" in (await client.read())["error"]

        for method in ("explore", "cancel"):
            response = await client.call("retired", method, {})
            assert response["ok"] is False and response["id"] == "retired"

        await client.send_raw(b"x" * (2 * 1024 * 1024 + 16) + b"\n")
        assert "超过 2 MiB" in (await client.read())["error"]
        status = await client.call("status-after-limit", "status", {})
        assert status["ok"] is True and status["result"]["state"] == "closed"
        assert (await client.call("close", "close", {}))["result"]["state"] == "closed"
        await client.close()
        assert process.returncode == 0
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


@pytest.mark.asyncio
async def test_driver_start_failure_preserves_exception_chain():
    script = """
import asyncio, driver
async def fail_start(self, params):
    try:
        raise ValueError('fixture initialize failed')
    except ValueError as cause:
        raise RuntimeError('start aborted') from cause
driver.BrowserRuntime.start = fail_start
asyncio.run(driver.main())
"""
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        "-c",
        script,
        cwd=SIDECAR_DIR,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    client = DriverProcess(process)
    try:
        response = await client.call("failed-start", "start", {"userDataDir": "/tmp/x"})
        assert response["ok"] is False and response["errorType"] == "RuntimeError"
        assert "RuntimeError: start aborted" in response["error"]
        assert "ValueError: fixture initialize failed" in response["error"]
        await client.close()
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


def test_chained_exception_preserves_types_and_strips_multiline_noise():
    try:
        try:
            raise ValueError("gateway\n rejected")
        except ValueError as cause:
            raise RuntimeError("outer failure") from cause
    except RuntimeError as error:
        message = exception_diagnostic(error)
    assert message == "RuntimeError: outer failure；原因：ValueError: gateway rejected"


def test_empty_and_duplicate_messages_keep_type_without_duplicates():
    error = AssertionError("same")
    error.__cause__ = ValueError("same")
    assert exception_diagnostic(error) == (
        "AssertionError: same；原因：ValueError: same"
    )
    assert exception_diagnostic(AssertionError()) == "AssertionError"


@pytest.mark.parametrize(
    "depth,truncated", [(0, False), (3, True), (20, True)]
)
def test_long_chains_and_messages_are_bounded(depth, truncated):
    current = ValueError("root")
    for level in range(depth):
        outer = RuntimeError(f"layer-{level}-" + "y" * 2000)
        outer.__cause__ = current
        current = outer
    message = exception_diagnostic(current)
    assert message.startswith("RuntimeError:" if depth else "ValueError:")
    assert message.endswith("…") is truncated
    assert len(message) <= 4000


def test_cyclic_exception_causes_terminate():
    a = ValueError("cycle-a")
    b = RuntimeError("cycle-b")
    a.__cause__ = b
    b.__cause__ = a
    assert exception_diagnostic(a) == "ValueError: cycle-a；原因：RuntimeError: cycle-b"
