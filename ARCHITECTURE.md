# Architecture

## Layers

```
React UI (src/)
  pages/, components/, hooks/   presentation and local UI state
  lib/api.ts                    typed wrapper over Tauri invoke
  lib/validation.ts             mirrors Rust limits for instant feedback
        │  invoke("clicker_start" | "settings_save" | ...)
Tauri commands (src-tauri/src/lib.rs)
  AppState, command handlers, global emergency-stop shortcut
        │
Clicker controller (clicker/controller.rs)   one run at a time, non-blocking start/stop
        │
Execution engine (clicker/engine.rs)         generic over MouseInput, cancellable loop
        │
Input abstraction (input/mod.rs)             trait MouseInput
        │
Platform adapter (input/enigo_backend.rs)    enigo → SendInput / CoreGraphics / XTest
```

Persistence (`settings.rs`) is independent of the engine: JSON file in the app config directory, written atomically.

## Key decisions

- **Engine is UI-free and device-free.** `run_clicks` takes `&mut dyn MouseInput` and a stop flag, so unit tests use a fake device and cover cancellation, error release and fixed positioning without touching the OS.
- **Cancellation is cooperative.** Sleeps are sliced into 10 ms steps and check an `AtomicBool`, so a stop is observed within about 10 ms. Nothing blocks the Tauri command thread: `clicker_start` spawns a worker thread.
- **Buttons are always released.** On input errors the engine sends a release for the active button before returning.
- **One run at a time.** `ClickerController::start` rejects a second start while a worker is alive. Stop while idle is a no-op.
- **Validation happens twice.** The frontend explains problems; the backend rejects them again (`ClickerConfig::validate`) because the frontend is not trusted.
- **Shortcut grammar is explicit.** `parse_shortcut` accepts a small key list only, so settings cannot register arbitrary keys.
- **Polling only while active.** The status hook polls every 150 ms only while a run is running or stopping.

## Click-interval timing

- `intervalMs` is the **sleep between clicks**, measured after each click finishes. The period between clicks is therefore `intervalMs` plus the time the OS takes to deliver the click (measured at about 5–20 ms on Windows).
- The first click happens after `startDelayMs`. The delay is not counted in the interval.
- Stop checks run in 10 ms slices during both the delay and the interval, so a stop takes effect within about 10 ms.
- Intervals below 10 ms are rejected. The limit exists to avoid flooding the OS input queue, not because the OS cannot send faster.

## Dashboard and workflows

- Dashboard layout is a presentation concern. It reads status through `useClickerStatus` and never starts or stops work itself.
- Future customizable dashboards should store layout as data (a list of widget ids and positions) in settings, separate from any workflow definition.
- Workflows own execution. A dashboard widget can request a run through the same command the Auto Clicker page uses, but layout changes never alter a running workflow.

## Extending

- New input types (keyboard, macro playback) should add a trait alongside `MouseInput` and a module under `src-tauri/src/`, rather than changing the clicker.
- Platform-specific code belongs behind `input/` (or a sibling platform module), never in the engine.
- Future workflow models should be serialisable structs validated on import; no scripts are executed from files.
