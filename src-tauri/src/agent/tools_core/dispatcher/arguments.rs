//! MCP 只公布 schema，不保证调用方提供合法参数。复用目录检查基础字段，防止
//! 错误类型和越界数组被提取器当作“未提供”。跨字段规则和日志来源枚举由领域层校验。
use crate::agent::tool_error::ToolError;
use crate::shared::path::integer_u64;
use serde_json::Value;

fn invalid(message: impl std::fmt::Display) -> ToolError {
    ToolError::new(format!("错误：{message}")).with_code("invalid_args")
}

pub(super) fn check(schema: &Value, args: &Value) -> Result<(), ToolError> {
    let fields = args
        .as_object()
        .ok_or_else(|| invalid("工具参数必须是对象"))?;
    if let Some(required) = schema["required"].as_array() {
        for name in required.iter().filter_map(Value::as_str) {
            if !fields.contains_key(name) {
                return Err(invalid(format!("缺少必填参数 {name}")));
            }
        }
    }
    for (name, value) in fields {
        if let Some(rule) = schema["properties"].get(name) {
            check_field(name, value, rule)?;
        } else if schema["additionalProperties"] == false {
            return Err(invalid(format!("不支持参数 {name}")));
        }
    }
    Ok(())
}

fn check_field(name: &str, value: &Value, rule: &Value) -> Result<(), ToolError> {
    let valid = match rule["type"].as_str() {
        Some("string") => value.as_str().is_some_and(|text| {
            rule["minLength"]
                .as_u64()
                .is_none_or(|min| text.chars().count() as u64 >= min)
                && rule["maxLength"]
                    .as_u64()
                    .is_none_or(|max| text.chars().count() as u64 <= max)
                && rule["enum"]
                    .as_array()
                    .is_none_or(|allowed| allowed.contains(value))
        }),
        Some("boolean") => value.is_boolean(),
        Some("integer") => integer_u64(value).is_some_and(|n| {
            rule["minimum"].as_u64().is_none_or(|min| n >= min)
                && rule["maximum"].as_u64().is_none_or(|max| n <= max)
        }),
        Some("array") => {
            let items = value
                .as_array()
                .ok_or_else(|| invalid(format!("{name} 必须是数组")))?;
            let count = items.len() as u64;
            if rule["minItems"].as_u64().is_some_and(|min| count < min)
                || rule["maxItems"].as_u64().is_some_and(|max| count > max)
            {
                return Err(invalid(format!("{name} 数组长度超出允许范围")));
            }
            for item in items {
                check_field(name, item, &rule["items"])?;
            }
            true
        }
        // sources[].oneOf 由 LogSource 从原值严格反序列化。
        _ => true,
    };
    if !valid {
        return Err(invalid(format!("参数 {name} 的类型或取值不符合工具定义")));
    }
    Ok(())
}
