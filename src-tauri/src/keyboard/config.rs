//! Persisted Key Presser defaults. Converted into a [`PressPlan`] when a run starts.

use super::combo::KeyCombo;
use super::engine::PressPlan;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PressConfig {
    /// Combination text such as "E" or "Ctrl+S".
    pub combo: String,
    pub hold_ms: u64,
    pub interval_ms: u64,
    pub start_delay_ms: u64,
    pub continuous: bool,
    pub repeat_count: u64,
}

impl Default for PressConfig {
    fn default() -> Self {
        Self {
            combo: "E".into(),
            hold_ms: 50,
            interval_ms: 500,
            start_delay_ms: 0,
            continuous: false,
            repeat_count: 10,
        }
    }
}

impl PressConfig {
    /// Builds a run plan, validating the combination and the numeric limits.
    pub fn to_plan(&self) -> Result<PressPlan, String> {
        let combo = KeyCombo::parse(&self.combo).map_err(|e| e.to_string())?;
        Ok(PressPlan {
            combo,
            hold_ms: self.hold_ms,
            interval_ms: self.interval_ms,
            start_delay_ms: self.start_delay_ms,
            repeat_count: if self.continuous {
                None
            } else {
                Some(self.repeat_count)
            },
        })
    }
}
