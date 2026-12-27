//! 同一份超时策略供工具 schema、设置页、连通性测试与实际调用使用。

use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TimeoutPolicy {
    pub min: u64,
    pub max: u64,
    pub default_secs: u64,
}

pub(crate) const IMAGE_TIMEOUT: TimeoutPolicy = TimeoutPolicy {
    min: 30,
    max: 300,
    default_secs: 120,
};
pub(crate) const FETCH_TIMEOUT: TimeoutPolicy = TimeoutPolicy {
    min: 10,
    max: 300,
    default_secs: 30,
};

impl TimeoutPolicy {
    pub fn schema(self) -> Value {
        json!({"type": "integer", "minimum": self.min, "maximum": self.max})
    }

    pub fn valid(self, value: Option<u32>) -> Option<u32> {
        value.filter(|secs| (self.min..=self.max).contains(&u64::from(*secs)))
    }

    pub fn resolve(self, declared: Option<u64>, configured: Option<u32>) -> u64 {
        declared
            .or_else(|| self.valid(configured).map(u64::from))
            .unwrap_or(self.default_secs)
            .clamp(self.min, self.max)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declared_timeout_precedes_settings_and_policy() {
        for policy in [IMAGE_TIMEOUT, FETCH_TIMEOUT] {
            assert_eq!(policy.resolve(Some(100), Some(70)), 100);
            assert_eq!(policy.resolve(None, Some(70)), 70);
            assert_eq!(policy.resolve(None, Some(0)), policy.default_secs);
            assert_eq!(policy.resolve(Some(0), None), policy.min);
            assert_eq!(policy.resolve(Some(301), None), policy.max);
        }
    }
}
