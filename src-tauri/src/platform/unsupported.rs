//! Capture is not implemented off Windows in this phase.

use crate::macros::recorder::{CaptureSink, InputCapture};

pub struct UnsupportedCapture;

impl UnsupportedCapture {
    pub fn new() -> Self {
        Self
    }
}

impl Default for UnsupportedCapture {
    fn default() -> Self {
        Self::new()
    }
}

impl InputCapture for UnsupportedCapture {
    fn start(&mut self, _sink: CaptureSink, _record_keys: bool) -> Result<(), String> {
        Err(
            "Macro recording is only implemented on Windows in this phase. The macro \
             editor, storage and playback work on every platform."
                .into(),
        )
    }

    fn stop(&mut self) {}
}
