use std::fmt;

#[derive(Debug, Clone)]
pub struct ToolError {
    pub message: String,
    pub code: Option<String>,
}

impl ToolError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: None,
        }
    }

    pub fn cancelled(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: Some("cancelled".to_string()),
        }
    }

    pub fn with_code(mut self, code: impl Into<String>) -> Self {
        self.code = Some(code.into());
        self
    }
}

impl fmt::Display for ToolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ToolError {}

impl From<String> for ToolError {
    fn from(value: String) -> Self {
        Self::new(value)
    }
}

impl From<&str> for ToolError {
    fn from(value: &str) -> Self {
        Self::new(value)
    }
}
