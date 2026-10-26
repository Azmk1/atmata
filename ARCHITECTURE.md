# Architecture

## Layers

```
React UI (src/)
  pages/, components/, hooks/   presentation and local UI state
  lib/api.ts                    typed wrapper over Tauri invoke
  lib/validation.ts             mirrors Rust limits for instant feedback
        │  invoke("clicker_start" | "key_presser_start" | "settings_save" | ...)
Tauri commands (src-tauri/src/lib.rs)
  AppState, command handlers, hotkey wiring, exit handling
        │
Controllers (clicker/controller.rs, keyboard/controller.rs)
  one run at a time per tool, non-blocking start/stop, shared input lease
        │
Engines (clicker/engine.rs, keyboard/engine.rs)
  generic over MouseInput / KeyboardInput, cancellable loops
        │
Input abstraction (input/mod.rs, keyboard/engine.rs traits)
  traits MouseInput and KeyboardInput
        │
Platform adapters (input/enigo_backend.rs, keyboard/enigo_backend.rs)
  enigo → SendInput / CoreGraphics / XTest
```

Persistence (`settings.rs`) and hotkey registration (`hotkeys.rs`) are independent of the engines. `input/lease.rs` is the only shared state between the two automations.

## Key decisions

- **Engines are UI-free and device-free.** `run_clicks` and `run_presses` take a trait object plus a stop flag, so unit tests use fake devices and cover cancellation, error release, modifier ordering and positioning without touching the OS.
- **Cancellation is cooperative.** Sleeps are sliced into 10 ms steps that check an `AtomicBool`, so a stop is observed within about 10 ms. Tauri commands never block: each start spawns a worker thread.
- **One input owner at a time.** `InputLease` is an exclusive foreground-input lease shared by both controllers. A conflicting start is rejected immediately with a message naming the current owner; there is no queueing and no blocking, so no deadlock is possible. The guard is dropped when the worker ends, including on panic, so completion, cancellation, failure and thread death all release it. This is deliberately small: a future workflow scheduler can replace the lease with per-action reservations without touching the engines.
- **Keyboard ownership is explicit.** The keyboard engine records every successful key-down in a `Held` list and releases by popping that list, so each key is released exactly once, in reverse press order, on every exit path. A failed modifier press still releases whatever went down before it.
- **Exit releases held input.** `run()` handles `RunEvent::ExitRequested` and calls `shutdown(500 ms)` on both controllers. Each shutdown sets the stop flag and waits for its worker, because the engine releases keys as part of stopping. Without that wait, closing the app mid-hold left Ctrl/Shift/main key down at the OS level (observed, then fixed).
- **Validation happens twice.** The frontend explains problems; the backend rejects them again (`ClickerConfig::validate`, `validate_press_plan`) because the frontend is not trusted.
- **Hotkeys are validated before registration.** `hotkeys::register_all` parses all three shortcuts, rejects duplicates among them, then registers emergency stop first. Any OS failure unregisters what this call registered and the caller re-registers the previous set, so a bad edit cannot remove emergency-stop protection.
- **Status polling follows the run.** The shared status hook polls every 150 ms while a run is running or stopping, and once a second otherwise. Polling only while active was not enough: a run started by a global hotkey left the mounted page and the Dashboard reporting the previous state (measured: five real key presses delivered while the Dashboard still showed "Ready"), which is the same defect class as the Phase 1 UI staying Idle after Start. The idle poll is the smallest fix that also covers a run started by the Dashboard's emergency stop or by another window; it is deliberately one shared hook rather than per-tool loops.

## Lifecycle

Backend state per tool: `Idle`, `Running`, `Stopping`, `Finished { stats }`, `Stopped { stats }`, `Error { stats, message }`. The UI renders exactly that state, so it can never stay "Idle" while the backend runs. `Starting` is represented by the tool's `busy` flag on the button instead of a separate backend state.

## Click and key timing semantics

- `intervalMs` is the **sleep between actions**, measured after the previous action finishes. The period between clicks (or presses) is therefore `intervalMs` plus the action duration: for the Key Presser that is `holdMs + intervalMs`.
- The first action happens after `startDelayMs`. The delay is not counted in the interval.
- Stop checks run in 10 ms slices during delays, holds and intervals, so a stop takes effect within about 10 ms.
- Limits: interval ≥ 10 ms (rejects values that would flood the OS input queue), key hold 0–3000 ms, start delay ≤ 60 s. These are enforced in both the UI and Rust.

## Counters

`RunStats.successful_clicks` counts actions whose full down/up sequence the OS input API accepted; it is not proof of target receipt. `failed_clicks` counts input-call failures. A press interrupted during its hold is reported as stopped and is not counted as successful.

## Dashboard and workflows

- Dashboard layout is a presentation concern. It reads status through shared hooks and never starts work itself; the emergency-stop control calls the same commands the tool pages use.
- Future customizable dashboards should store layout as data (a list of widget ids and positions) in settings, separate from any workflow definition.
- Workflows own execution. A dashboard widget can request a run through the same command the tool pages use, but layout changes never alter a running workflow.

## Extending

- New automation types should add a trait alongside `MouseInput`/`KeyboardInput` and a module under `src-tauri/src/`, rather than changing an engine.
- Platform-specific code belongs behind `input/` or `keyboard/`, never in an engine.
- Future workflow models should be serialisable structs validated on import; no scripts are executed from files.
