"""可见观察者租约驱动的单路预览。"""

import asyncio
import math
import time

CAPTURE_TIMEOUT_SECONDS = 3


class PreviewStream:
    def __init__(self, runtime, *, monotonic=time.monotonic, wall_clock=time.time):
        self.runtime = runtime
        self.monotonic = monotonic
        self.wall_clock = wall_clock
        self.revision = -1
        self.observers = {}
        self.epoch = 0
        self.sequence = 0
        self.changed = asyncio.Event()

    def replace(self, params):
        revision = params.get("revision")
        if type(revision) is not int or not 0 <= revision <= 2**64 - 1:
            raise ValueError("预览 revision 必须为 u64")
        if revision <= self.revision:
            return {"revision": self.revision, "accepted": False}
        values = params.get("observers")
        if not isinstance(values, list):
            raise TypeError("预览 observers 必须是数组")
        now = self.monotonic()
        observers = {}
        for value in values:
            if not isinstance(value, dict):
                raise TypeError("预览 observer 必须是对象")
            observer_id = value.get("observerId")
            lease_ms = value.get("leaseMs")
            if not isinstance(observer_id, str) or not observer_id.strip():
                raise ValueError("预览 observerId 不能为空")
            if observer_id in observers:
                raise ValueError("预览 observerId 重复")
            if (
                type(lease_ms) not in (int, float)
                or not math.isfinite(lease_ms)
                or lease_ms <= 0
            ):
                raise ValueError("预览 leaseMs 必须为正有限数值")
            observers[observer_id] = now + min(lease_ms, 8000) / 1000
        active_before = {key for key, expiry in self.observers.items() if expiry > now}
        if active_before != set(observers):
            self.epoch += 1
        self.observers = observers
        self.revision = revision
        self.changed.set()
        return {"revision": revision, "accepted": True}

    def context(self):
        browser = self.runtime.browser
        if browser is None or self.runtime.closing:
            return None
        return (browser, self.epoch)

    def observed(self, context):
        if context is None:
            return False
        now = self.monotonic()
        return any(expiry > now for expiry in self.observers.values())

    def current(self, context):
        return (
            context is not None and self.context() == context and self.observed(context)
        )

    def report_error(self, context, error):
        if not self.current(context):
            return
        message = f"浏览器预览采集失败：{type(error).__name__}"
        self.runtime.emit(
            {
                "event": "preview_error",
                "sessionId": self.runtime.session_id,
                "message": message,
            }
        )
        self.runtime.log(message)

    async def capture(self):
        context = self.context()
        if not self.observed(context):
            return False
        try:
            async with asyncio.timeout(CAPTURE_TIMEOUT_SECONDS):
                frame = await self.runtime.screenshot()
                captured_at = int(self.wall_clock() * 1000)
                url = await context[0].get_current_page_url()
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 — 预览采集失败只上报 preview_error，不中断后台采集
            self.report_error(context, error)
            return False
        if not self.current(context):
            return False
        self.sequence += 1
        self.runtime.emit(
            {
                "event": "frame",
                "sessionId": self.runtime.session_id,
                "sequence": self.sequence,
                "capturedAt": captured_at,
                "url": url,
                **frame,
            }
        )
        if url != self.runtime.url:
            self.runtime.url = url
            self.runtime.status()
        return True

    async def run(self):
        next_capture = 0.0
        while self.runtime.browser is not None and not self.runtime.closing:
            self.changed.clear()
            if not self.observed(self.context()):
                await self.changed.wait()
                continue
            delay = next_capture - self.monotonic()
            if delay > 0:
                try:
                    await asyncio.wait_for(self.changed.wait(), timeout=delay)
                except TimeoutError:
                    pass
                continue
            await self.capture()
            next_capture = self.monotonic() + 1
