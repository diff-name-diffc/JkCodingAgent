"""在导入 browser-use 前关闭隐式网络服务及版本自检。"""

import logging
import os
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path


def _expected_browser_use_version() -> str:
    requirements = Path(__file__).with_name("requirements.txt").read_text(encoding="utf-8")
    for line in requirements.splitlines():
        line = line.strip()
        if line.startswith("browser-use=="):
            return line.split("==", 1)[1].strip()
    raise RuntimeError("requirements.txt 缺少 browser-use==<version> 固定版本")


EXPECTED_BROWSER_USE_VERSION = _expected_browser_use_version()


def verify_dependency():
    try:
        installed = version("browser-use")
    except PackageNotFoundError as error:
        raise RuntimeError(
            f"浏览器服务需要安装 browser-use=={EXPECTED_BROWSER_USE_VERSION}"
        ) from error
    if installed != EXPECTED_BROWSER_USE_VERSION:
        raise RuntimeError(
            f"浏览器服务需要 browser-use=={EXPECTED_BROWSER_USE_VERSION}，实际为 {installed}"
        )


for name, value in {
    "ANONYMIZED_TELEMETRY": "false",
    "BROWSER_USE_CLOUD_SYNC": "false",
    "BROWSER_USE_DISABLE_EXTENSIONS": "1",
    "BROWSER_USE_LOGGING_LEVEL": "error",
    "BROWSER_USE_SETUP_LOGGING": "false",
    "BROWSER_USE_VERSION_CHECK": "false",
}.items():
    os.environ[name] = value

verify_dependency()
logging.basicConfig(level=logging.ERROR)
