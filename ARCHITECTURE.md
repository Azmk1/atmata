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

Macros (macros/)
  model.rs      typed, versioned event list (data only, nothing executable)
  validate.rs   key names, balanced press/release invariants, deterministic repair
  store.rs      one atomic JSON file per macro under the app config folder
  recorder.rs   capture events → macro events (filtering, coalescing, trimming)
  playback.rs   engine generic over MacroInput, drift-free schedule, pause/stop
  controller.rs recorder and playback controllers (one run each, shared lease)
        │
platform/windows.rs   WH_KEYBOARD_LL + WH_MOUSE_LL hooks → bounded channel
macros/enigo_macro.rs enigo → SendInput for playback
```

Persistence (`settings.rs`), the macro store (`macros/store.rs`) and hotkey registration (`hotkeys.rs`) are independent of the engines. `input/lease.rs` is the only shared state between the four things that can act on input.

## Release packaging

`npm run dev` and a packaged build differ only in how the frontend is loaded:

- `tauri build` runs `npm run build` (`tsc` then Vite) and embeds `dist/` in the executable. At runtime the webview loads `http://tauri.localhost/`, served by Tauri from those embedded assets. There is no Vite process, no `localhost:1420` and no watching, so a packaged app needs nothing else running.
- `tauri.conf.json` carries the identity that everything else derives from: product name and window title (`Universal Desktop Automation`), version (`0.1.0`), publisher and copyright (shown in the executable's file properties and the installer), and the identifier `dev.uda.desktop`. The identifier decides `app_config_dir()` (`%APPDATA%\dev.uda.desktop`), so changing it would orphan existing settings and macros; it stays fixed.
- Icons come from `src-tauri/icons/`; the Windows build uses `icon.ico` for the executable and the installer.
- `bundle.targets` is `all`; this phase built the NSIS target only (`npx tauri build --bundles nsis`). The installer is per-user (no elevation, `%LOCALAPPDATA%\Universal Desktop Automation`) and leaves `%APPDATA%\dev.uda.desktop` alone, which is why upgrades keep settings and macros.
- `bundle.windows.webviewInstallMode` is `downloadBootstrapper`: if WebView2 is missing, the installer fetches Microsoft's bootstrapper. That is the only network step in the whole product, and it is the installer's, not the app's.
- Development-only behaviour is never compiled in. The devtools port and the recorder's synthetic-input filter are environment variables read at runtime (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `UDA_TEST_RECORD_INJECTED`), so a release build is identical whether or not the harness launches it.
- The page container is a single scrolling element; `App` resets its scroll position when the page changes, so a newly opened page starts at the top rather than at the previous page's offset (observed in release QA, then fixed).

## Key decisions

- **Engines are UI-free and device-free.** `run_clicks` and `run_presses` take a trait object plus a stop flag, so unit tests use fake devices and cover cancellation, error release, modifier ordering and positioning without touching the OS.
- **Cancellation is cooperative.** Sleeps are sliced into 10 ms steps that check an `AtomicBool`, so a stop is observed within about 10 ms. Tauri commands never block: each start spawns a worker thread.
- **One input owner at a time.** `InputLease` is an exclusive foreground-input lease shared by both controllers. A conflicting start is rejected immediately with a message naming the current owner; there is no queueing and no blocking, so no deadlock is possible. The guard is dropped when the worker ends, including on panic, so completion, cancellation, failure and thread death all release it. This is deliberately small: a future workflow scheduler can replace the lease with per-action reservations without touching the engines.
- **Keyboard ownership is explicit.** The keyboard engine records every successful key-down in a `Held` list and releases by popping that list, so each key is released exactly once, in reverse press order, on every exit path. A failed modifier press still releases whatever went down before it.
- **Exit releases held input.** `run()` handles `RunEvent::ExitRequested` and calls `shutdown(500 ms)` on every controller (clicker, key presser, playback, recorder). Each shutdown sets the stop flag and waits for its worker, because the engine releases keys as part of stopping and the recorder owns an OS hook. Without that wait, closing the app mid-hold left Ctrl/Shift/main key down at the OS level (observed, then fixed).
- **A macro is data.** `MacroDocument` is a versioned list of typed events with an explicit delay before each one. There is no script, no expression and no file-controlled behaviour: playback interprets a fixed set of five event kinds, so an imported file can only describe input, never execute anything.
- **Recording never blocks the OS hook.** The low-level hook callbacks only read the event struct, skip synthetic input (`LLKHF_INJECTED` / `LLMHF_INJECTED`) and `try_send` a `Copy` event into a bounded channel. All filtering, timing and allocation happens on the recorder thread. A full channel increments a dropped counter instead of stalling the hook.
- **Recording filtering is explicit.** Auto-repeat is collapsed to one press, stray releases are dropped, the stop shortcut's own key and the emergency-stop key are excluded, mouse moves are coalesced by distance or time, and presses still held when recording stops are removed. The last rule is what makes a stop in the middle of a chord produce a replayable macro instead of a stuck modifier.
- **Playback timing is absolute, not chained.** Targets are `origin + running_sum(delay) / speed`, so rounding cannot accumulate across a long macro; a repetition starts immediately after the previous one ends. Pause slides the remaining schedule by the paused duration and is only honoured between events. Waits wake every 5 ms to check stop, so a stop is observed within about one timer tick.
- **Playback releases only what it pressed.** Each successful press is recorded and removed only after its release succeeds; anything still held is released in reverse order on completion, stop, error and shutdown. A release for something this run did not press is skipped, so a macro cannot let go of a key the user is holding.
- **One input owner, four users.** The same lease covers the Auto Clicker, Key Presser, macro playback and the recorder. The recorder takes it even though it sends nothing: recording while an automation runs would capture synthetic input, and a tool starting mid-recording would mix its own input into the macro. A conflict names the holder and is rejected immediately, so no deadlock is possible.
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

## Macro schema and timing

```json
{
  "schemaVersion": 1,
  "id": "m-1793094067000-0",
  "name": "Fill the form",
  "createdAt": "2026-10-27T09:41:07Z",
  "modifiedAt": "2026-10-27T09:41:07Z",
  "events": [
    { "delayMs": 0, "type": "mouseMove", "x": 640, "y": 480 },
    { "delayMs": 120, "type": "mouseDown", "button": "left" },
    { "delayMs": 40, "type": "mouseUp", "button": "left" },
    { "delayMs": 200, "type": "keyDown", "key": "Ctrl" },
    { "delayMs": 30, "type": "keyDown", "key": "A" },
    { "delayMs": 60, "type": "keyUp", "key": "A" },
    { "delayMs": 10, "type": "keyUp", "key": "Ctrl" }
  ]
}
```

- `delayMs` is the wait **before** the event, measured from the end of the previous event (or from playback start for the first). The absolute position is the running sum, so editing one delay does not renumber the rest.
- `key` is a single canonical key name (`A`, `F5`, `Space`, `Ctrl`). Modifiers are their own events, in the order they were pressed, which is what preserves chord order without a chord data type.
- `x`/`y` are physical screen pixels, the same space the Auto Clicker uses.
- Limits: 20 000 events per macro, 10 minutes between events, 4 MiB per file, 30 minutes per recording session and 1000 playback repetitions.
- Validation requires a balanced, properly nested press/release sequence. An invalid macro is refused by `macro_play`, never partially replayed.

## Counters

`RunStats.successful_clicks` counts actions whose full down/up sequence the OS input API accepted; it is not proof of target receipt. `failed_clicks` counts input-call failures. A press interrupted during its hold is reported as stopped and is not counted as successful. The same rule applies to the Key Presser's counters and to macro playback's `sent`/`failed` pair: `sent` is incremented when the input call returns without error, so it means "handed to Windows", not "received by a window". Whether a target actually got the event is a question for a recording target (the acceptance harness compares its log), and it is deliberately not checked per event, because that would put an expensive query in the send loop.

## Dashboard and workflows

- Dashboard layout is a presentation concern. It reads status through shared hooks and never starts work itself; the emergency-stop control calls the same commands the tool pages use.
- Future customizable dashboards should store layout as data (a list of widget ids and positions) in settings, separate from any workflow definition.
- Workflows own execution. A dashboard widget can request a run through the same command the tool pages use, but layout changes never alter a running workflow.

## Extending

- New automation types should add a trait alongside `MouseInput`/`KeyboardInput` and a module under `src-tauri/src/`, rather than changing an engine.
- Platform-specific code belongs behind `input/` or `keyboard/`, never in an engine.
- Future workflow models should be serialisable structs validated on import; no scripts are executed from files.
- Macro events are already close to workflow nodes: each one has a type, typed fields and an explicit delay. A workflow model can wrap a `Vec<MacroEvent>` as its "actions" node without changing the recorder or the playback engine.
- Recording is behind `InputCapture`/`CaptureFactory`. Adding macOS or Linux capture means one new implementation of that trait; nothing in the recorder core imports a platform API.
