# Roadmap

## Phase 1 (done, Windows-accepted)

- Tauri 2 shell with the eight-section navigation
- Auto Clicker: button, interval, fixed or continuous repeat, start delay, current or fixed position
- Global emergency-stop shortcut and Start/Stop controls
- Settings persistence (JSON in the app config folder)

## Phase 2A (done, Windows-accepted)

- Key Presser: single keys and modifier combinations, hold duration, interval, start delay, fixed count or continuous
- Explicit keyboard ownership: every held key released in reverse order on completion, stop, emergency stop, error and app exit
- Shared input lease so the Auto Clicker and Key Presser cannot send input at the same time
- Hotkey system: emergency stop plus toggle hotkeys for both tools, validated, conflict-checked, persisted
- Unified lifecycle states and a shared status hook for both tools
- Versioned settings schema (2) with migration from Phase 1
- Dashboard shows real status for both tools, an active indicator and an emergency-stop control

Acceptance evidence for Phase 2A is recorded in [.uda-test/README.md](.uda-test/README.md). Both tools and the hotkey system were exercised against the real desktop app with real OS input; see that file for what was and was not verified.

## Phase 2B (done, Windows-accepted)

- Macro Recorder: real Windows mouse and keyboard capture with per-event timing, a visible recording indicator and a keyboard toggle for mouse-only recordings
- Editable timeline: change delays, delete, reorder and insert events, with validation that refuses to replay an unbalanced key or button sequence
- Playback engine: speed scaling, fixed repeats, start delay, pause/resume, Stop and emergency stop, through the same input lease as the other tools
- Local macro library: atomic versioned JSON files, plus validated import and export with size and event-count limits
- Recording and playback hotkeys, persisted with the existing settings schema (3)
- No Lua scripting, no full workflow editor and no updater yet

Acceptance evidence for Phase 2B is recorded in [.uda-test/README.md](.uda-test/README.md). Recording of synthetic input for the harness requires the documented `UDA_TEST_RECORD_INJECTED=1` launch flag; nothing else about capture changes.

Known limits after 2B: recording is Windows-only, a macro records one key per event (chords are separate down/up events), Windows input timing is not hard real-time, and sensitive-field detection is best-effort (documented in [SECURITY.md](SECURITY.md)).

## Phase 3: Workflows

- Sequences of actions with delays and simple conditions
- My Automations library with save, rename and delete
- A concurrency model beyond the single input lease (per-action reservations, queueing)

## Phase 4: Platform hardening

- Run the GUI, keyboard and hotkey tests on macOS and Linux X11
- Decide on Wayland support and document the outcome
- Installers for all three platforms

## Later, not planned yet

- Image-recognition triggers
- Background-window targeting, only where the OS officially supports it
- Position picker that reports physical coordinates, removing the DPI manual-entry trap
