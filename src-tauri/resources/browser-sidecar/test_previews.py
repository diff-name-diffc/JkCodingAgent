import asyncio

import previews
import pytest
from previews import PreviewStream


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += seconds


class FakeBrowser:
    def __init__(self):
        self.url = "https://example.test/"

    async def get_current_page_url(self):
        return self.url


class FakeRuntime:
    def __init__(self):
        self.session_id = "session"
        self.browser = FakeBrowser()
        self.closing = False
        self.url = self.browser.url
        self.emitted = []
        self.logs = []

    def emit(self, event):
        self.emitted.append(event)

    def log(self, message):
        self.logs.append(message)

    def status(self):
        return {"state": "ready", "url": self.url}

    async def screenshot(self):
        return {
            "data": "data:image/jpeg;base64,AA==",
            "width": 1280,
            "height": 800,
        }


def snapshot(revision, entries):
    return {
        "revision": revision,
        "observers": [
            {"observerId": observer_id, "leaseMs": lease_ms}
            for observer_id, lease_ms in entries
        ],
    }


def frames(stream_runtime):
    return [item for item in stream_runtime.emitted if item.get("event") == "frame"]


def errors(stream_runtime):
    return [
        item for item in stream_runtime.emitted if item.get("event") == "preview_error"
    ]


@pytest.fixture
def setup():
    clock = Clock()
    runtime = FakeRuntime()
    return runtime, PreviewStream(runtime, monotonic=clock, wall_clock=clock), clock


@pytest.mark.asyncio
async def test_observers_gate_capture_share_frames_and_expire(setup):
    runtime, stream, clock = setup
    assert await stream.capture() is False
    stream.replace(snapshot(1, [("view-a", 1000)]))
    assert await stream.capture() is True
    stream.replace(snapshot(2, [("view-a", 3000), ("view-b", 3000)]))
    assert await stream.capture() is True
    captured = frames(runtime)
    assert [item["sequence"] for item in captured] == [1, 2]
    assert all(item["sessionId"] == "session" for item in captured)
    assert all("toolCallId" not in item and "runId" not in item for item in captured)
    clock.advance(3.01)
    assert await stream.capture() is False


def test_revision_lease_cap_and_invalid_snapshots_do_not_mutate(setup):
    _runtime, stream, clock = setup
    invalid = [
        {"revision": -1, "observers": []},
        {"revision": 1, "observers": "bad"},
        snapshot(1, [("", 1000)]),
        snapshot(1, [("same", 1000), ("same", 2000)]),
        snapshot(1, [("zero", 0)]),
        snapshot(1, [("inf", float("inf"))]),
    ]
    for params in invalid:
        with pytest.raises((TypeError, ValueError)):
            stream.replace(params)
        assert stream.revision == -1

    stream.replace(snapshot(1, [("view", 60000)]))
    assert stream.observers["view"] == pytest.approx(clock.now + 8)
    epoch = stream.epoch
    stream.replace(snapshot(2, [("view", 2000)]))
    assert stream.epoch == epoch
    assert stream.replace(snapshot(1, [])) == {"revision": 2, "accepted": False}
    stream.replace(snapshot(3, []))
    assert stream.epoch == epoch + 1


@pytest.mark.asyncio
@pytest.mark.parametrize("boundary", ["hidden", "closed", "browser-replaced"])
async def test_inflight_frame_dropped_across_visibility_or_browser_boundaries(
    setup, boundary
):
    runtime, stream, _clock = setup
    stream.replace(snapshot(1, [("view", 5000)]))
    original = runtime.screenshot

    async def screenshot_then_change():
        frame = await original()
        if boundary == "hidden":
            stream.replace(snapshot(2, []))
        elif boundary == "closed":
            runtime.closing = True
        else:
            runtime.browser = FakeBrowser()
        return frame

    runtime.screenshot = screenshot_then_change
    assert await stream.capture() is False
    assert frames(runtime) == []


@pytest.mark.asyncio
async def test_live_renewal_preserves_inflight_frame_and_run_coalesces(setup):
    runtime, stream, _clock = setup
    stream.replace(snapshot(1, [("view", 5000)]))
    original = runtime.screenshot

    async def screenshot_with_renewal():
        frame = await original()
        stream.replace(snapshot(2, [("view", 5000)]))
        return frame

    runtime.screenshot = screenshot_with_renewal
    assert await stream.capture() is True
    assert len(frames(runtime)) == 1

    stream.changed.set()
    task = asyncio.create_task(stream.run())
    try:
        await asyncio.sleep(0.05)
        count = len(frames(runtime))
        stream.replace(snapshot(3, [("view", 5000), ("extra", 5000)]))
        await asyncio.sleep(0.05)
        assert len(frames(runtime)) == count
    finally:
        runtime.browser = None
        stream.changed.set()
        await asyncio.wait_for(task, timeout=1)


@pytest.mark.asyncio
async def test_capture_budget_and_late_errors_respect_visibility(setup, monkeypatch):
    runtime, stream, _clock = setup
    monkeypatch.setattr(previews, "CAPTURE_TIMEOUT_SECONDS", 0.02)
    stream.replace(snapshot(1, [("view", 5000)]))

    async def slow_screenshot():
        await asyncio.sleep(0.1)
        return await FakeRuntime().screenshot()

    runtime.screenshot = slow_screenshot
    assert await stream.capture() is False
    assert len(errors(runtime)) == 1 and len(runtime.logs) == 1

    async def fail_after_hiding():
        stream.replace(snapshot(2, []))
        raise RuntimeError("late failure")

    runtime.screenshot = fail_after_hiding
    assert await stream.capture() is False
    assert len(errors(runtime)) == 1
