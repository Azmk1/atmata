use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Fastest allowed interval. Anything faster is rejected to avoid flooding the OS input queue.
pub const MIN_INTERVAL_MS: u64 = 10;
/// Longest allowed interval (one hour).
pub const MAX_INTERVAL_MS: u64 = 3_600_000;
/// Longest allowed start delay (one minute).
pub const MAX_START_DELAY_MS: u64 = 60_000;
/// Largest fixed repeat count accepted.
pub const MAX_REPEAT_COUNT: u64 = 1_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MouseButton {
    Left,
    Right,
    Middle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepeatMode {
    /// Click a fixed number of times, then stop.
    Count,
    /// Click until the user stops it.
    Continuous,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PositionMode {
    /// Click wherever the cursor currently is.
    Current,
    /// Move to the given screen coordinates before each click.
    Fixed,
    /// Treat the given coordinates as an offset inside the locked target's client
    /// area. Resolved to physical pixels immediately before each click.
    Window,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClickerConfig {
    pub button: MouseButton,
    pub interval_ms: u64,
    pub repeat_mode: RepeatMode,
    pub repeat_count: u64,
    pub start_delay_ms: u64,
    pub position_mode: PositionMode,
    pub x: i32,
    pub y: i32,
}

impl Default for ClickerConfig {
    fn default() -> Self {
        Self {
            button: MouseButton::Left,
            interval_ms: 100,
            repeat_mode: RepeatMode::Count,
            repeat_count: 10,
            start_delay_ms: 0,
            position_mode: PositionMode::Current,
            x: 0,
            y: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ConfigError {
    #[error(
        "Click interval must be between {MIN_INTERVAL_MS} and {MAX_INTERVAL_MS} ms (got {0} ms)."
    )]
    IntervalOutOfRange(u64),
    #[error("Repeat count must be between 1 and {MAX_REPEAT_COUNT} (got {0}).")]
    RepeatCountOutOfRange(u64),
    #[error("Start delay must be at most {MAX_START_DELAY_MS} ms (got {0} ms).")]
    StartDelayOutOfRange(u64),
}

impl ClickerConfig {
    /// Validates the configuration, returning the first problem found.
    pub fn validate(&self) -> Result<(), ConfigError> {
        if !(MIN_INTERVAL_MS..=MAX_INTERVAL_MS).contains(&self.interval_ms) {
            return Err(ConfigError::IntervalOutOfRange(self.interval_ms));
        }
        if self.start_delay_ms > MAX_START_DELAY_MS {
            return Err(ConfigError::StartDelayOutOfRange(self.start_delay_ms));
        }
        if self.repeat_mode == RepeatMode::Count
            && !(1..=MAX_REPEAT_COUNT).contains(&self.repeat_count)
        {
            return Err(ConfigError::RepeatCountOutOfRange(self.repeat_count));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_is_valid() {
        assert!(ClickerConfig::default().validate().is_ok());
    }

    #[test]
    fn rejects_dangerously_fast_interval() {
        let cfg = ClickerConfig {
            interval_ms: MIN_INTERVAL_MS - 1,
            ..Default::default()
        };
        assert_eq!(
            cfg.validate(),
            Err(ConfigError::IntervalOutOfRange(MIN_INTERVAL_MS - 1))
        );
    }

    #[test]
    fn accepts_boundary_intervals() {
        let min = ClickerConfig {
            interval_ms: MIN_INTERVAL_MS,
            ..Default::default()
        };
        let max = ClickerConfig {
            interval_ms: MAX_INTERVAL_MS,
            ..Default::default()
        };
        assert!(min.validate().is_ok());
        assert!(max.validate().is_ok());
    }

    #[test]
    fn rejects_zero_interval() {
        let cfg = ClickerConfig {
            interval_ms: 0,
            ..Default::default()
        };
        assert_eq!(cfg.validate(), Err(ConfigError::IntervalOutOfRange(0)));
    }

    #[test]
    fn rejects_zero_repeat_count_in_count_mode() {
        let cfg = ClickerConfig {
            repeat_count: 0,
            ..Default::default()
        };
        assert_eq!(cfg.validate(), Err(ConfigError::RepeatCountOutOfRange(0)));
    }

    #[test]
    fn ignores_repeat_count_in_continuous_mode() {
        let cfg = ClickerConfig {
            repeat_mode: RepeatMode::Continuous,
            repeat_count: 0,
            ..Default::default()
        };
        assert!(cfg.validate().is_ok());
    }

    #[test]
    fn rejects_excessive_start_delay() {
        let cfg = ClickerConfig {
            start_delay_ms: MAX_START_DELAY_MS + 1,
            ..Default::default()
        };
        assert!(matches!(
            cfg.validate(),
            Err(ConfigError::StartDelayOutOfRange(_))
        ));
    }
}
