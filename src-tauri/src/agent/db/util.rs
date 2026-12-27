//! 领域无关的共享常量与助手函数。

use chrono::Utc;
pub(super) fn now() -> String {
    Utc::now().to_rfc3339()
}
