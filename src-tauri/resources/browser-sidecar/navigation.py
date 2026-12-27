"""手动浏览导航策略：本地 file 路径由 Rust 入口校验授权，其余协议沿用上游安全策略。"""

from typing import ClassVar

from browser_use.browser.watchdogs.security_watchdog import SecurityWatchdog


class ManagedSecurityWatchdog(SecurityWatchdog):
    policy: ClassVar = None

    def _is_url_allowed(self, url):
        if str(url).lower().startswith("file:"):
            return True
        return super()._is_url_allowed(url)


def install_navigation_policy(policy):
    import browser_use.browser.watchdogs.security_watchdog as module

    ManagedSecurityWatchdog.policy = policy
    module.SecurityWatchdog = ManagedSecurityWatchdog
