"""一个浏览器会话对应一个共享的本地手动浏览器。"""

import asyncio
from pathlib import Path

import bootstrap  # noqa: F401
from browser_use import Browser, BrowserProfile
from browser_use.browser.events import (
    ClickCoordinateEvent,
    GoBackEvent,
    NavigateToUrlEvent,
    RefreshEvent,
)
from browser_use.browser.profile import ProxySettings
from dialogs import install_dialog_policy
from navigation import install_navigation_policy
from previews import PreviewStream


class BrowserRuntime:
    def __init__(self, session_id, emit):
        self.session_id = session_id
        self.emit = emit
        self.browser = None
        self.user_data_dir = None
        self.locale = None
        self.timezone = None
        self.url = None
        self.viewport = {"width": 1280, "height": 800}
        self.state = "closed"
        self.closing = False
        self.frames = None
        self.preview = PreviewStream(self)
        self.mutation_lock = asyncio.Lock()
        self.close_lock = asyncio.Lock()
        install_dialog_policy(self)
        install_navigation_policy(self)

    def log(self, message):
        self.emit({"event": "log", "sessionId": self.session_id, "message": message})

    def status(self, state=None, message=None):
        if state is not None:
            self.state = state
        value = {
            "sessionId": self.session_id,
            "state": self.state,
            "url": self.url,
            "message": message,
        }
        self.emit({"event": "status", "sessionId": self.session_id, "status": value})
        return value

    def require_open(self):
        if self.closing:
            raise RuntimeError("浏览器正在关闭")

    def require_browser(self):
        if self.browser is None:
            raise RuntimeError("浏览器尚未启动")
        return self.browser

    async def start(self, params):
        async with self.mutation_lock:
            self.require_open()
            if self.browser is not None:
                return self.status()
            raw_dir = params.get("userDataDir")
            if not raw_dir or not Path(raw_dir).is_absolute():
                raise ValueError("userDataDir 必须为绝对路径")
            self.user_data_dir = str(Path(raw_dir))
            Path(self.user_data_dir).mkdir(parents=True, exist_ok=True)
            self.locale = params.get("locale") or None
            self.timezone = params.get("timezone") or None
            self.viewport = params.get("viewport") or self.viewport
            proxy = params.get("proxy")
            if isinstance(proxy, str):
                proxy = {"server": proxy}
            self.closing = False
            self.status("starting", "正在启动本地浏览器")
            self.browser = Browser(
                browser_profile=BrowserProfile(
                    user_data_dir=self.user_data_dir,
                    profile_directory=params.get("profileDirectory") or "Default",
                    headless=bool(params.get("headless", True)),
                    viewport=self.viewport,
                    window_size=self.viewport,
                    proxy=ProxySettings(**proxy) if proxy else None,
                    downloads_path=str(Path(self.user_data_dir) / "downloads"),
                    keep_alive=True,
                    use_cloud=False,
                    enable_default_extensions=False,
                    captcha_solver=False,
                    permissions=[],
                    highlight_elements=False,
                    auto_download_pdfs=False,
                    args=[f"--lang={self.locale}"] if self.locale else [],
                )
            )
            try:
                await self.browser.start()
            except BaseException:
                await self.close_browser()
                raise
            self.url = await self.browser.get_current_page_url()
            self.frames = asyncio.create_task(self.preview.run())
            self.frames.add_done_callback(self._report_frames_exit)
            return self.status("ready")

    def _report_frames_exit(self, task):
        if not task.cancelled() and task.exception() is not None:
            self.log(f"浏览器预览采集已停止：{type(task.exception()).__name__}")

    def set_preview(self, params):
        return self.preview.replace(params)

    async def dispatch(self, event):
        pending = self.require_browser().event_bus.dispatch(event)
        await pending
        return await pending.event_result(raise_if_any=True, raise_if_none=False)

    async def manual(self, method, params):
        async with self.mutation_lock:
            self.require_open()
            browser = self.require_browser()
            if method == "open_url":
                await self.dispatch(NavigateToUrlEvent(url=str(params["url"])))
            elif method == "back":
                await self.dispatch(GoBackEvent())
            elif method == "reload":
                await self.dispatch(RefreshEvent())
            elif method == "click":
                await self.dispatch(
                    ClickCoordinateEvent(
                        coordinate_x=int(params["x"]), coordinate_y=int(params["y"])
                    )
                )
            else:
                raise ValueError(f"未知浏览器操作：{method}")
            self.url = await browser.get_current_page_url()
            return self.status("ready")

    async def screenshot(self):
        browser = self.require_browser()
        session = await browser.get_or_create_cdp_session(focus=False)
        result = await session.cdp_client.send.Page.captureScreenshot(
            params={"format": "jpeg", "quality": 65, "captureBeyondViewport": False},
            session_id=session.session_id,
        )
        return {"data": f"data:image/jpeg;base64,{result['data']}", **self.viewport}

    async def close_browser(self):
        async with self.close_lock:
            self.closing = True
            try:
                if self.frames:
                    self.frames.cancel()
                    await asyncio.gather(self.frames, return_exceptions=True)
                    self.frames = None
                if self.browser is not None:
                    await asyncio.wait_for(self.browser.kill(), timeout=8)
                    self.browser = None
                self.url = None
                self.status("closed")
            finally:
                self.closing = False

    async def close(self):
        await self.close_browser()
        return self.status()
