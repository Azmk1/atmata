//! Key combinations: an optional set of modifiers plus exactly one primary key.
//! Parsing is strict so arbitrary text cannot become an unexpected key press.

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Modifier keys supported in a combination. Order here is the press order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Modifier {
    Ctrl,
    Alt,
    Shift,
    Meta,
}

/// The non-modifier key of a combination.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PrimaryKey {
    /// A single character key, stored lowercase: a-z, 0-9.
    Char(char),
    Space,
    Enter,
    Tab,
    Escape,
    Backspace,
    Delete,
    Insert,
    Home,
    End,
    PageUp,
    PageDown,
    Up,
    Down,
    Left,
    Right,
    Pause,
    /// Function keys F1..=F24.
    F(u8),
}

/// A validated combination. Modifiers are kept sorted and deduplicated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyCombo {
    pub modifiers: Vec<Modifier>,
    pub key: PrimaryKey,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ComboError {
    #[error("Key is empty. Choose a key such as E, F or Space.")]
    Empty,
    #[error("Unknown key \"{0}\".")]
    UnknownKey(String),
    #[error("A combination can have only one main key (found \"{0}\" after another key).")]
    TooManyKeys(String),
    #[error("Modifier \"{0}\" was listed more than once.")]
    DuplicateModifier(String),
}

impl KeyCombo {
    /// Parses text such as "Ctrl+Shift+S", "Space" or "F5".
    /// Modifiers may appear in any order; the primary key must be last.
    pub fn parse(text: &str) -> Result<Self, ComboError> {
        let parts: Vec<&str> = text
            .split('+')
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .collect();
        if parts.is_empty() {
            return Err(ComboError::Empty);
        }
        let mut modifiers: Vec<Modifier> = Vec::new();
        let mut key: Option<PrimaryKey> = None;
        for part in parts {
            if let Some(m) = parse_modifier(part) {
                if modifiers.contains(&m) {
                    return Err(ComboError::DuplicateModifier(part.to_string()));
                }
                modifiers.push(m);
            } else if key.is_some() {
                return Err(ComboError::TooManyKeys(part.to_string()));
            } else {
                key = Some(
                    parse_primary(part).ok_or_else(|| ComboError::UnknownKey(part.to_string()))?,
                );
            }
        }
        let key = key.ok_or(ComboError::Empty)?;
        modifiers.sort();
        Ok(Self { modifiers, key })
    }

    /// Human-readable name of just the main key, e.g. "S" or "F5".
    pub fn primary_label(&self) -> String {
        primary_name(&self.key)
    }

    /// Human-readable form, e.g. "Ctrl+Shift+S".
    pub fn label(&self) -> String {
        let mut out: Vec<String> = self
            .modifiers
            .iter()
            .map(|m| modifier_name(*m).to_string())
            .collect();
        out.push(primary_name(&self.key));
        out.join("+")
    }
}

fn parse_modifier(text: &str) -> Option<Modifier> {
    Some(match text.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => Modifier::Ctrl,
        "alt" => Modifier::Alt,
        "shift" => Modifier::Shift,
        "meta" | "win" | "cmd" | "super" => Modifier::Meta,
        _ => return None,
    })
}

fn modifier_name(m: Modifier) -> &'static str {
    match m {
        Modifier::Ctrl => "Ctrl",
        Modifier::Alt => "Alt",
        Modifier::Shift => "Shift",
        Modifier::Meta => "Meta",
    }
}

fn parse_primary(text: &str) -> Option<PrimaryKey> {
    let lower = text.to_ascii_lowercase();
    if lower.chars().count() == 1 {
        let c = lower.chars().next()?;
        if c.is_ascii_alphanumeric() {
            return Some(PrimaryKey::Char(c));
        }
        return None;
    }
    if let Some(n) = lower.strip_prefix('f') {
        if let Ok(n) = n.parse::<u8>() {
            if (1..=24).contains(&n) {
                return Some(PrimaryKey::F(n));
            }
        }
    }
    Some(match lower.as_str() {
        "space" => PrimaryKey::Space,
        "enter" | "return" => PrimaryKey::Enter,
        "tab" => PrimaryKey::Tab,
        "escape" | "esc" => PrimaryKey::Escape,
        "backspace" => PrimaryKey::Backspace,
        "delete" | "del" => PrimaryKey::Delete,
        "insert" | "ins" => PrimaryKey::Insert,
        "home" => PrimaryKey::Home,
        "end" => PrimaryKey::End,
        "pageup" => PrimaryKey::PageUp,
        "pagedown" => PrimaryKey::PageDown,
        "up" => PrimaryKey::Up,
        "down" => PrimaryKey::Down,
        "left" => PrimaryKey::Left,
        "right" => PrimaryKey::Right,
        "pause" => PrimaryKey::Pause,
        _ => return None,
    })
}

fn primary_name(key: &PrimaryKey) -> String {
    match key {
        PrimaryKey::Char(c) => c.to_ascii_uppercase().to_string(),
        PrimaryKey::F(n) => format!("F{n}"),
        PrimaryKey::Space => "Space".into(),
        PrimaryKey::Enter => "Enter".into(),
        PrimaryKey::Tab => "Tab".into(),
        PrimaryKey::Escape => "Escape".into(),
        PrimaryKey::Backspace => "Backspace".into(),
        PrimaryKey::Delete => "Delete".into(),
        PrimaryKey::Insert => "Insert".into(),
        PrimaryKey::Home => "Home".into(),
        PrimaryKey::End => "End".into(),
        PrimaryKey::PageUp => "PageUp".into(),
        PrimaryKey::PageDown => "PageDown".into(),
        PrimaryKey::Up => "Up".into(),
        PrimaryKey::Down => "Down".into(),
        PrimaryKey::Left => "Left".into(),
        PrimaryKey::Right => "Right".into(),
        PrimaryKey::Pause => "Pause".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_key() {
        let c = KeyCombo::parse("e").unwrap();
        assert!(c.modifiers.is_empty());
        assert_eq!(c.key, PrimaryKey::Char('e'));
    }

    #[test]
    fn parses_named_and_function_keys() {
        assert_eq!(KeyCombo::parse("Space").unwrap().key, PrimaryKey::Space);
        assert_eq!(KeyCombo::parse("enter").unwrap().key, PrimaryKey::Enter);
        assert_eq!(KeyCombo::parse("F12").unwrap().key, PrimaryKey::F(12));
    }

    #[test]
    fn modifiers_are_sorted_regardless_of_input_order() {
        let a = KeyCombo::parse("Shift+Ctrl+s").unwrap();
        let b = KeyCombo::parse("Ctrl+Shift+S").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.modifiers, vec![Modifier::Ctrl, Modifier::Shift]);
    }

    #[test]
    fn label_round_trips() {
        assert_eq!(KeyCombo::parse("alt+tab").unwrap().label(), "Alt+Tab");
        assert_eq!(
            KeyCombo::parse("ctrl+shift+e").unwrap().label(),
            "Ctrl+Shift+E"
        );
    }

    #[test]
    fn rejects_empty_text() {
        assert_eq!(KeyCombo::parse(""), Err(ComboError::Empty));
        assert_eq!(KeyCombo::parse("  + "), Err(ComboError::Empty));
    }

    #[test]
    fn rejects_modifier_only_combo() {
        assert_eq!(KeyCombo::parse("Ctrl+Shift"), Err(ComboError::Empty));
    }

    #[test]
    fn rejects_two_primary_keys() {
        assert!(matches!(
            KeyCombo::parse("A+B"),
            Err(ComboError::TooManyKeys(_))
        ));
    }

    #[test]
    fn rejects_duplicate_modifier() {
        assert!(matches!(
            KeyCombo::parse("Ctrl+Control+S"),
            Err(ComboError::DuplicateModifier(_))
        ));
    }

    #[test]
    fn rejects_unknown_and_out_of_range_keys() {
        assert!(matches!(
            KeyCombo::parse("Banana"),
            Err(ComboError::UnknownKey(_))
        ));
        assert!(matches!(
            KeyCombo::parse("F25"),
            Err(ComboError::UnknownKey(_))
        ));
        assert!(matches!(
            KeyCombo::parse("%"),
            Err(ComboError::UnknownKey(_))
        ));
    }
}
