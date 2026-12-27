"""替换固定版本 browser-use 的自动弹窗策略：手动浏览期间一律拒绝弹窗。"""

import asyncio
from typing import ClassVar

from browser_use.browser.events import TabCreatedEvent
from browser_use.browser.watchdog_base import BaseWatchdog
from pydantic import PrivateAttr


async def handle_dialog(root, policy, data, session_id=None):
    if session_id is None:
        policy.log("弹窗缺少 CDP sessionId，无法关闭")
        return
    kind = data.get("type", "alert")
    preview = " ".join(str(data.get("message", "")).split())[:200]
    try:
        async with asyncio.timeout(2):
            await root.send.Page.handleJavaScriptDialog(
                params={"accept": False}, session_id=session_id
            )
        policy.log(f"已关闭页面弹窗（{kind}）：{preview}")
    except Exception as error:  # noqa: BLE001 — 弹窗回调失败仅记日志，不能打断事件总线
        policy.log(f"弹窗处理失败：{type(error).__name__}")


class ManagedPopupsWatchdog(BaseWatchdog):
    LISTENS_TO: ClassVar = [TabCreatedEvent]
    EMITS: ClassVar = []
    policy: ClassVar = None
    _registered: bool = PrivateAttr(default=False)

    async def on_TabCreatedEvent(self, event: TabCreatedEvent) -> None:
        session = await self.browser_session.get_or_create_cdp_session(
            target_id=event.target_id, focus=False
        )
        await session.cdp_client.send.Page.enable(session_id=session.session_id)
        policy = type(self).policy
        if policy.locale:
            await session.cdp_client.send.Emulation.setLocaleOverride(
                params={"locale": policy.locale}, session_id=session.session_id
            )
        if policy.timezone:
            await session.cdp_client.send.Emulation.setTimezoneOverride(
                params={"timezoneId": policy.timezone}, session_id=session.session_id
            )
        if self._registered:
            return
        self._registered = True
        root = self.browser_session.cdp_client

        async def on_dialog(data, session_id=None):
            await handle_dialog(root, policy, data, session_id)

        root.register.Page.javascriptDialogOpening(on_dialog)


def install_dialog_policy(policy) -> None:
    import browser_use.browser.watchdogs.popups_watchdog as module

    ManagedPopupsWatchdog.policy = policy
    module.PopupsWatchdog = ManagedPopupsWatchdog
