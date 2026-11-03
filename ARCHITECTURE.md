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
  traits MouseInput, KeyboardInput and MacroInput
        │
Input safety (input/safety.rs)
  shortcut-release barrier, optional target-window lock, guarded devices
        │
Platform adapters (input/enigo_backend.rs, keyboard/enigo_backend.rs)
  enigo → SendInput / CoreGraphics / XTest
  input/windows_probe.rs   HWND/process identity, rects, point ownership, key state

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

Workflows (workflows/)
  model.rs      versioned node/edge document; canvas positions kept beside the config
  validate.rs   draft checks, linear-graph checks, resolved execution plan
  executor.rs   runs a plan over MacroInput, composing key press and macro playback
  controller.rs one run, shared lease, pause/stop, live progress, bounded shutdown
  store.rs      one atomic versioned JSON file per workflow in the app config folder
```

Persistent state (`settings.rs`), the macro store (`macros/store.rs`), the workflow store (`workflows/store.rs`), hotkey registration (`hotkeys.rs`) and Start/Stop/Toggle dispatch (`shortcuts.rs`) are independent of the engines. `input/lease.rs` is the only shared state between the five things that can act on input; `input/safety.rs` is the one policy every one of them consults before a press.

## Acceptance harness after Phase 4A.5-F

Phase 4A.5-F chose **Option C**: retire the PowerShell native-input adapter now, keep the
authorization and execution tests input-free, and design future real-input acceptance around the
application's Rust engine. The adapter and its production entrypoint are deleted, not retained as
a dormant parallel input path.

```
Layer A  AcceptanceTicket.ps1 + AcceptanceAuthorization.ps1
         read-only target facts, scenario/action/payload validation, one-use ticket,
         explicit authorization result. No input API and no window activation.
                              │ complete result only
                              ▼
Layer B  AcceptanceExecution.ps1 + tests/MockInputAdapter.ps1
         envelope/ticket/cancellation/target/payload checks, typed mock result,
         stage and attempt accounting. Input-free by construction.

No Layer C exists. Native dispatch belongs only to
application controllers → Rust engines → InputSafety → guarded devices → Enigo.
```

- **The duplicate engine is gone.** `NativeInputAdapter.ps1`, `Invoke-GatedInput.ps1` and the
  Node adapter that invoked it were removed. No supported acceptance script reaches a native
  input API. The only remaining native acceptance helper is fixed key-up recovery, which is
  documented separately and is never part of a test.
- **Authorization result, not a boolean convention.** A `UDA.AcceptanceAuthorization` object
  records outcome, scenario, action, target identity, coordinate, payload, expiry, consumed state
  and whether an attempt was made. Execution rejects missing, malformed, expired, unconsumed or
  already-attempted objects.
- **One-use state is external.** Layer A mints a ticket, validates it, atomically renames it and
  returns a result with `Consumed = true`. The rename is the one-use arbitration point.
- **The retained execution contract is mock-only.** `AcceptanceExecution.ps1` still validates
  authorization, target binding, cancellation and payload before calling an explicitly injected
  mock. It has no native declaration and no production caller. This keeps the Phase 4A.3
  regression tests useful without preserving a second input engine.
- **Attempt is not success.** A typed `UDA.AcceptanceExecution` result has a stage, a dispatch
  attempt flag, an adapter-success flag and a separate target-delivery flag. A null, false,
  contradictory or wrong-action mock result is an attempted dispatch that failed; a pre-adapter
  exception is not an attempt. Target-side delivery is never inferred from the OS accepting input.
- **The app owns future real acceptance.** A future live flow must configure a bounded workflow or
  tool through the debug app, let the normal Rust controller take the input lease and target lock,
  and observe the target-side event log. No PowerShell native bridge is planned.
- **The app has its own safety path.** An acceptance authorization is not a substitute for Rust
  target identity, foreground, point ownership, lease and dispatch-time checks.

## Development MCP

`tools/uda-dev-mcp/` is a separate private Node package, not a Tauri module and not part of the
production build. It talks to the running debug webview over the existing devtools harness and to
the same acceptance scripts the Windows tests use:

```
Freebuff
  │ MCP stdio (six validated tools)
  ▼
uda-dev-mcp
  │ fixed Tauri operations through the restricted cdp.mjs transport
  ▼
debug app with a disposable UDA_TEST_DATA_DIR
  │ workflow_simulate only
  ▼
no OS input (simulation has no device and takes no lease)
```

- **No second automation engine.** Validation is `workflow_validate`/`workflow_check`, simulation is
  `workflow_simulate`; there is no real-input scenario. The MCP never calls an input device itself.
- **No generic expression transport.** `cdp.mjs` has no `eval`/`evalfile` command. Its `op` names are
  fixed, and the MCP sends bounded documents to `app-validate`/`app-simulate` over stdin; arbitrary
  page JavaScript is not accepted.
- **Two read-only Rust commands support it.** `app_info` returns version, PID, debug flag, data root
  (debug builds only) and start time. `input_lease_status` returns the current lease owner. Neither
  can take, release or change anything.
- **The development seam is debug-only.** `UDA_TEST_DATA_DIR` is compiled under
  `#[cfg(debug_assertions)]`; a release build keeps the original config-dir call site. The installer
  is not modified.
- **Real input is not an MCP tool.** `real-branch-true` is a retired compatibility id that fails
  before target access. The PowerShell native adapter was removed in 4A.5-F. A future real
  acceptance action belongs to the application's Rust path and a new reviewed live design, not to
  MCP. The MCP never accepts a PID, HWND or coordinate.
- **Evidence and profiles are MCP-owned directories.** `tools/uda-dev-mcp/evidence/` and
  `work/` are ignored by git. Paths are resolved by real path, symlinks that escape are rejected,
  and the app's reported data root must be under `.uda-test/` or the MCP work root.
- **No process ownership is invented.** The MCP does not launch the app or target. Cleanup stops
  only the active workflow and releases the lock recorded in the current session; a restarted MCP
  cannot claim an earlier process or evidence.

## Release packaging

`npm run dev` and a packaged build differ only in how the frontend is loaded:

- `tauri build` runs `npm run build` (`tsc` then Vite) and embeds `dist/` in the executable. At runtime the webview loads `http://tauri.localhost/`, served by Tauri from those embedded assets. There is no Vite process, no `localhost:1420` and no watching, so a packaged app needs nothing else running.
- `tauri.conf.json` carries the identity that everything else derives from: product name and window title (`Universal Desktop Automation`), version (`0.1.0`), publisher and copyright (shown in the executable's file properties and the installer), and the identifier `dev.uda.desktop`. The identifier decides `app_config_dir()` (`%APPDATA%\dev.uda.desktop`), so changing it would orphan existing settings and macros; it stays fixed.
- Icons come from `src-tauri/icons/`; the Windows build uses `icon.ico` for the executable and the installer.
- `bundle.targets` is `all`; this phase built the NSIS target only (`npx tauri build --bundles nsis`). The installer is per-user (no elevation, `%LOCALAPPDATA%\Universal Desktop Automation`) and leaves `%APPDATA%\dev.uda.desktop` alone, which is why upgrades keep settings and macros.
- `bundle.windows.webviewInstallMode` is `downloadBootstrapper`: if WebView2 is missing, the installer fetches Microsoft's bootstrapper. That is the only network step in the whole product, and it is the installer's, not the app's.
- **One process per session.** `run()` claims the named Windows mutex `dev.uda.desktop.single-instance` before creating the Tauri app. A second launch finds the mutex owned, asks the existing window to restore and come forward, and exits with code 0 without building a webview. Two copies would otherwise hold independent input leases and compete for the same global shortcuts. The mutex is held for the process lifetime; the non-Windows path is a no-op and unverified.
- **Settings are recoverable.** `settings::load` copies an unreadable `settings.json` to `settings.json.corrupt` before falling back to defaults. Writes stay atomic (temp file then rename), so a failed save cannot truncate the only file. The recovery copy is one generation and best-effort; if it cannot be written, startup still uses defaults.
- **The shell announces the page, not its contents.** The main scroll container is no longer a live region (a screen reader re-announced every control on updates); a visually hidden live region contains only the page name. A "Skip to main content" link targets the focusable `<main>` element, and navigation lists only implemented pages.
- Development-only behaviour is never compiled in. The devtools port and the recorder's synthetic-input filter are environment variables read at runtime (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `UDA_TEST_RECORD_INJECTED`), so a release build is identical whether or not the harness launches it.
- The page container is a single scrolling element; `App` resets its scroll position when the page changes, so a newly opened page starts at the top rather than at the previous page's offset (observed in release QA, then fixed).

## Key decisions

- **Engines are UI-free and device-free.** `run_clicks` and `run_presses` take a trait object plus a stop flag, so unit tests use fake devices and cover cancellation, error release, modifier ordering and positioning without touching the OS.
- **Cancellation is cooperative.** Sleeps are sliced into 10 ms steps that check an `AtomicBool`, so a stop is observed within about 10 ms. Tauri commands never block: each start spawns a worker thread.
- **One input owner at a time.** `InputLease` is an exclusive foreground-input lease shared by the clicker, key presser, playback, recorder and workflow runner. A conflicting start is rejected immediately with a message naming the current owner; there is no queueing and no blocking, so no deadlock is possible. The guard is dropped when the worker ends, including on panic, so completion, cancellation, failure and thread death all release it. This is deliberately small: a future workflow scheduler can replace the lease with per-action reservations without touching the engines.
- **Safety is a device wrapper, not a controller feature.** `InputSafety::guard_mouse`, `guard_keyboard` and `guard_macro` wrap the platform device, so the clicker, Key Presser, playback and workflow (including a nested Run Macro) all pass through the same checks. A press is checked immediately before the OS call; a release is never blocked, because input this run owns must come up even after the target disappears. Fakes and unlocked devices use the default `check_hold`, so engine tests stay device-free.
- **The hotkey barrier tracks physical keys.** Each registered shortcut carries the virtual-key codes of its modifiers (generic plus left/right variants) and main key. A hotkey start is queued, then a short-lived helper thread waits on `GetAsyncKeyState` until those keys have been up for a 15 ms settle interval, with a 1.2 s bound. It does not use a fixed sleep, and a synthetic release cannot satisfy it because the probe reads physical state. Stop and Emergency Stop cancel a pending entry; the pending list is the single place that prevents two starts for the same tool.
- **The target lock is fail-closed.** The lock records HWND, owning PID and process creation time, not the title. Every check verifies all three, foreground ownership, and for a point its window rect and `WindowFromPoint` owner. A failure is recorded once as the run's message, the device returns an error, the engine releases held input in reverse order, and the controller reports `Failed`/`Error` instead of `Stopped`. There is no fallback to unlocked mode.
- **Focus is rechecked during waits, not only at presses.** Playback waits and workflow delays call `check_hold` every poll, and a Key Press hold does the same, so losing the target during a long delay ends the run promptly rather than at the next node. A release after that still goes to the OS, but never as a new press into the newly focused window.
- **Keyboard ownership is explicit.** The keyboard engine records every successful key-down in a `Held` list and releases by popping that list, so each key is released exactly once, in reverse press order, on every exit path. A failed modifier press still releases whatever went down before it.
- **Exit releases held input.** `run()` handles `RunEvent::ExitRequested`: it sets the shutdown flag, cancels pending hotkey starts, then calls `shutdown(500 ms)` on every controller (clicker, key presser, playback, recorder, workflow runner). Each shutdown sets the stop flag and waits for its worker, because the engine releases keys as part of stopping and the recorder owns an OS hook. Without that wait, closing the app mid-hold left Ctrl/Shift/main key down at the OS level (observed, then fixed).
- **A macro is data.** `MacroDocument` is a versioned list of typed events with an explicit delay before each one. There is no script, no expression and no file-controlled behaviour: playback interprets a fixed set of five event kinds, so an imported file can only describe input, never execute anything.
- **Recording never blocks the OS hook.** The low-level hook callbacks only read the event struct, skip synthetic input (`LLKHF_INJECTED` / `LLMHF_INJECTED`) and `try_send` a `Copy` event into a bounded channel. All filtering, timing and allocation happens on the recorder thread. A full channel increments a dropped counter instead of stalling the hook.
- **Recording filtering is explicit.** Auto-repeat is collapsed to one press, stray releases are dropped, the stop shortcut's own key and the emergency-stop key are excluded, mouse moves are coalesced by distance or time, and presses still held when recording stops are removed. The last rule is what makes a stop in the middle of a chord produce a replayable macro instead of a stuck modifier.
- **Playback timing is absolute, not chained.** Targets are `origin + running_sum(delay) / speed`, so rounding cannot accumulate across a long macro; a repetition starts immediately after the previous one ends. Pause slides the remaining schedule by the paused duration and is only honoured between events. Waits wake every 5 ms to check stop, so a stop is observed within about one timer tick.
- **Playback releases only what it pressed.** Each successful press is recorded and removed only after its release succeeds; anything still held is released in reverse order on completion, stop, error and shutdown. A release for something this run did not press is skipped, so a macro cannot let go of a key the user is holding.
- **One input owner, five users.** The same lease covers the Auto Clicker, Key Presser, macro playback, the recorder and workflow runs. The recorder takes it even though it sends nothing: recording while an automation runs would capture synthetic input, and a tool starting mid-recording would mix its own input into the macro. A conflict names the holder and is rejected immediately, so no deadlock is possible.
- **A workflow is composed, not reimplemented.** `executor::run_plan` drives the same `MacroInput` device the macro player uses, calls `keyboard::engine::run_presses` for a Key Press node and calls `macros::playback::run_playback` inline for a Run Macro node. The workflow controller holds the lease for the whole run, so the macro engine is never asked to acquire it again; a Run Macro node therefore cannot deadlock against its own parent. One worker thread runs every node.
- **Validation happens twice.** The frontend explains problems; the backend rejects them again (`ClickerConfig::validate`, `validate_press_plan`) because the frontend is not trusted.
- **Hotkeys are validated before registration.** `hotkeys::register_all` parses every non-empty shortcut, rejects duplicates among the app's own bindings, then registers in safety order: emergency stop, every Stop action, then toggles and Start actions. Empty optional bindings are skipped. Any OS failure unregisters only this call's registrations and the caller restores the previous set; if even that set no longer registers, it falls back to the emergency stop alone, then to the built-in `Ctrl+Alt+Shift+Pause`, and reports every failure in the chain, so an edit cannot silently leave no global stop.
- **Start/Stop/Toggle semantics live in one place.** `shortcuts::apply` is the whole rule set: Start only when idle, Stop only when active, Toggle is exactly "stop if active, otherwise start". Everything goes through the existing controllers, so the input lease, duplicate-run guard and cooperative cancellation are unchanged; a hotkey callback never clicks the app's UI and never runs work on the callback thread.
- **Selection is by saved id, never by name.** `shortcuts::load_selected_macro` and `load_selected_workflow` read exactly the id stored in settings and return a named error when it is absent. A missing or invalid selection therefore injects no input and cannot silently run the previously opened item. Workflow shortcuts build the same validated plan as the editor's Run button before the controller takes the lease.
- **The MCP is a test client, not a product feature.** It has no input device of its own, no shell tool and no arbitrary process control. Its six tools map to existing Tauri commands or fixed acceptance scenarios, and the production installer contains none of it. This keeps the development surface from becoming a second, unreviewed automation path.
- **Status polling follows the run.** The shared status hook polls every 150 ms while a run is running or stopping, and once a second otherwise. Polling only while active was not enough: a run started by a global hotkey left the mounted page and the Dashboard reporting the previous state (measured: five real key presses delivered while the Dashboard still showed "Ready"), which is the same defect class as the Phase 1 UI staying Idle after Start. The idle poll is the smallest fix that also covers a run started by the Dashboard's emergency stop or by another window; it is deliberately one shared hook rather than per-tool loops.

## Lifecycle

Backend state per tool: `Idle`, `Running`, `Stopping`, `Finished { stats }`, `Stopped { stats }`, `Error { stats, message }`. The UI renders exactly that state, so it can never stay "Idle" while the backend runs. `Starting` is represented by the tool's `busy` flag on the button instead of a separate backend state.

## Click and key timing semantics

- `intervalMs` is the **sleep between actions**, measured after the previous action finishes. The period between clicks (or presses) is therefore `intervalMs` plus the action duration: for the Key Presser that is `holdMs + intervalMs`.
- The first action happens after `startDelayMs`. The delay is not counted in the interval.
- Stop checks run in 10 ms slices during delays, holds and intervals, so a stop takes effect within about 10 ms.
- Limits: interval ≥ 10 ms (rejects values that would flood the OS input queue), key hold 0–3000 ms, start delay ≤ 60 s. These are enforced in both the UI and Rust.

## Window-relative coordinates

One policy resolves every mouse point: `input/coordinates.rs` defines the typed `CoordinateMode` (`screen` or `window`) and `CoordinateSpec`, and `InputSafety::resolve` turns it into physical pixels immediately before dispatch. `screen` is the legacy physical-desktop space. `window` is an offset from the current client-area origin of the session target lock.

- **Target required.** A `window` point with no locked target is refused. There is deliberately no absolute fallback, so an unavailable target cannot turn a relative automation into a screen click.
- **Identity and geometry together.** The resolver verifies the target HWND, owning PID and process creation time, requires foreground ownership, reads `GetClientRect` plus `ClientToScreen`, and rejects an empty client area, an integer overflow, a point outside the client rectangle, or a point covered by another window.
- **Dispatch-time resolution.** `GuardedMouse` and `GuardedMacro` resolve each move immediately before the input call. Moving or resizing the target after saving therefore changes the physical point while preserving the stored client offset. The click guard rechecks the actual cursor owner.
- **All three engines share it.** The clicker calls `move_to_coordinate` for screen and window fixed modes, macro `MouseMove` events carry a mode, and workflow `mouseClick` nodes carry `coordinateMode`. None of them converts coordinates itself.
- **Compatibility.** Missing `mode`/`coordinateMode` fields deserialize to `screen`. Existing macro and workflow files are readable without a migration and are not rewritten on load; new documents write the explicit field. Clicker settings keep their existing schema and add a `window` position mode.
- **Recording.** In window mode the recorder converts each captured physical point to a client offset against the live target. If the target loses foreground, disappears or the pointer leaves its client area, the session fails closed instead of recording absolute fallbacks.
- **Simulation.** A simulated workflow never resolves a real window and never sends input. A window click is still represented by its typed node and coordinates; the trace does not claim a target-side check occurred.

## Macro schema and timing

```json
{
  "schemaVersion": 1,
  "id": "m-1793094067000-0",
  "name": "Fill the form",
  "createdAt": "2026-10-27T09:41:07Z",
  "modifiedAt": "2026-10-27T09:41:07Z",
  "events": [
    { "delayMs": 0, "type": "mouseMove", "mode": "screen", "x": 640, "y": 480 },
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
- `mode` is `screen` or `window`; a missing field means `screen` for older files. In `window` mode `x`/`y` are offsets from the locked target's client-area origin. The values are signed 32-bit integers: a monitor left of or above the primary display has a negative screen origin, and a client offset must lie inside the current client rectangle. Bounds are half-open, coordinates are never clamped, and addition overflow is refused.
- Limits: 20 000 events per macro, 10 minutes between events, 4 MiB per file, 30 minutes per recording session and 1000 playback repetitions.
- Validation requires a balanced, properly nested press/release sequence. An invalid macro is refused by `macro_play`, never partially replayed.

## Counters

`RunStats.successful_clicks` counts actions whose full down/up sequence the OS input API accepted; it is not proof of target receipt. `failed_clicks` counts input-call failures. A press interrupted during its hold is reported as stopped and is not counted as successful. The same rule applies to the Key Presser's counters and to macro playback's `sent`/`failed` pair: `sent` is incremented when the input call returns without error, so it means "handed to Windows", not "received by a window". Whether a target actually got the event is a question for a recording target (the acceptance harness compares its log), and it is deliberately not checked per event, because that would put an expensive query in the send loop.

## Workflow schema and execution

```json
{
  "schemaVersion": 2,
  "id": "w-1793094067000-0",
  "name": "Open the menu and press H",
  "createdAt": "2026-10-27T09:41:07Z",
  "modifiedAt": "2026-10-27T09:41:07Z",
  "variables": [],
  "nodes": [
    { "id": "start-1", "type": "start", "position": { "x": 80, "y": 160 } },
    {
      "id": "n-click",
      "type": "mouseClick",
      "button": "left",
      "coordinateMode": "window",
      "x": 400,
      "y": 400,
      "count": 1,
      "intervalMs": 100
    },
    { "id": "n-delay", "type": "delay", "durationMs": 900 },
    {
      "id": "n-key",
      "type": "keyPress",
      "combo": "H",
      "holdMs": 60,
      "count": 1,
      "intervalMs": 100
    },
    { "id": "end-1", "type": "end" }
  ],
  "edges": [
    { "id": "e-1", "source": "start-1", "target": "n-click" },
    { "id": "e-2", "source": "n-click", "target": "n-delay" },
    { "id": "e-3", "source": "n-delay", "target": "n-key" },
    { "id": "e-4", "source": "n-key", "target": "end-1" }
  ]
}
```

Schema 2 adds `variables` and optional `sourcePort`/`targetPort` fields on edges. A branch edge looks like `{ "id": "e-true", "source": "n-if", "sourcePort": "true", "target": "n-yes" }`; a loop body returns to its Loop with `"targetPort": "body"`, while its Exit edge continues after the loop.

- **Ten node kinds including the endpoints.** `mouseClick` (button, coordinate mode and x/y, count, interval), `keyPress` (combination, hold, count, interval), `delay` (ms), `runMacro` (saved macro id, repeat, speed), `setVariable` (declared name, typed value), `incrementVariable` (Number name, amount), `condition` (a typed comparison), `loop` (fixed count or while condition), `start`, `end`. Unknown `type` values fail to deserialise, so a workflow cannot smuggle in a node the engine does not know. A missing `coordinateMode` is legacy physical-screen behaviour; a window-click workflow is refused before its first action when no target is locked.
- **Variables are data, never expressions.** A schema-2 document declares up to 16 Number, Boolean or String variables with an initial value. The executor starts each run with those values in a map, and Set/Increment/Condition nodes are type-checked before any input is sent. No value is evaluated as code, and a variable cannot name a file, process or network endpoint.
- **Presentation is separate.** `position` and `viewport` are stored so the canvas can restore its layout; the executor never reads them. Moving a node cannot change behaviour, and the frontend can redraw without touching the plan.
- **Named ports and a bounded graph.** Schema 2 edges carry `sourcePort` and `targetPort` (`next`, `true`, `false`, `body`, `exit`). Validation requires exactly one Start and one End, at most one outgoing edge per named output, no self-connections, no duplicate endpoint pairs and no unreachable nodes. Joins are allowed. Only a Loop body back-edge may form a cycle; every loop has exactly one Body entry, one Body back-edge and one Exit, an exit may not re-enter the body, and nesting is capped at 8. Schema 1 documents still load unchanged; new kinds and variables require schema 2, and saving upgrades the file.
- **Save keeps a draft; Run enforces everything.** `workflow_save` checks the file shape (schema, name, ids, limits, labels, finite positions) so an unfinished graph can be kept. `workflow_run` calls `build_plan`, which adds the graph and variable rules, parses every combination, resolves every Run Macro node and the total delay limit, and turns ports into a cursor program. The frontend mirrors the same rules for instant feedback, but the backend result is authoritative.
- **Dry run shares the interpreter.** `workflow_simulate` builds the same `WorkflowPlan`, then calls `run_simulated`, which enters the same `run_cursor` with `input: None`. Mouse Click and Key Press nodes take their resolved transition without touching the device; Run Macro records a simulated start/completion without calling playback. Conditions, loops, variables, joins, step counts and trace use the unchanged code path. A simulated `ExecutionClock` advances by each Delay's duration, so waits are instant and the trace's elapsed time is deterministic. Simulation takes no input lease, runs no safety preflight and creates no device, but it still uses the one active-run slot and supports Pause/Stop. A plan must pass the same `build_plan` validation first, so simulation cannot execute an invalid graph.
- **Execution time is explicit.** `ExecutionClock` is either the wall clock or a simulated counter. The production timeout constant stays at one hour and the check is `elapsed >= MAX_EXECUTION_MS` at each step; tests can set the simulated clock to the exact boundary without sleeping. Nested loops reach the same check.
- **Plan resolution happens once.** Combinations are parsed, macro files are loaded and each macro's playback plan is built before any input is sent. A missing or invalid macro fails the run on its node and nothing is pressed. The cursor program stores resolved transitions; the executor does no text parsing or file access.
- **Timing.** Delay nodes wait in 10 ms slices and check stop first. Node timing is sequential: the next node starts after the previous one returns, so drift is bounded by the input call, not accumulated from a global schedule. Windows input timing is not hard real-time.
- **Pause and stop.** Pause is honoured before each node, during a Delay, and between the events of a Run Macro node. A Key Press node finishes its current press and hold before pausing, so pausing can never leave a key down. Stop uses the same cooperative flag as the other engines; a stop or pause reaches an in-flight Run Macro node through its playback control.
- **Progress.** The worker publishes `{index, total, completed, nodeId, lastNodeId, step, maxSteps, elapsedMs, loopId, loopIteration, branch, branchSource, variables, trace}` after each node starts and finishes. `step` counts node executions including loop repetitions and is capped at 100 000; `elapsedMs` stops moving when the worker finishes. `mode` distinguishes a real run from a simulation. The trace holds the last 50 rows with relative elapsed time, action, event, node title, loop id/iteration and branch, and deliberately omits key names, coordinates and window contents. A failed node is never counted as completed, and the status message names the node title. A refused start (safety or lease) resets the status to that attempted workflow with empty progress, so a previous run cannot masquerade as the new result. The UI only polls; it never drives execution.
- **Shutdown.** `RunEvent::ExitRequested` calls `shutdown(500 ms)` on the workflow controller before playback and the recorder, so a run inside a Run Macro node releases its keys before the process exits.

## Visual editor

The Workflows page uses [React Flow (`@xyflow/react`)](https://reactflow.dev) for pan, zoom, node dragging and connection handles. React Flow is a projection of ordinary React state: node data, positions and edges live in `useWorkflowEditor`, and the canvas only draws them and reports drags, selections and connections back. Nothing in the canvas executes anything. The dependency is the only sizeable addition in Phase 3A (about 20 transitive packages, MIT); it is loaded with the page and replaced a placeholder rather than an existing editor. Phase 3B.1 added a Variables panel and editors for the new nodes; handles are named by port, so a branch or loop body is connected explicitly rather than inferred from node order.

Phase 3B.2 keeps that projection and adds a small editor layer around it:

- **Templates are static data.** `lib/workflowTemplates.ts` holds four schema-2 documents. Creating one asks the backend for a fresh id, saves it, and applies it; no template is fetched and no template starts input.
- **Undo/Redo is editor state only.** `useWorkflowEditor` stores bounded snapshots of name, nodes, edges, variables and selection (100 entries). A snapshot deliberately excludes runtime status, viewport and dirty state. Each structural or inspector edit records one snapshot; node drags record one at drag start. Opening a document clears both stacks, and undo/redo are disabled while a run is active.
- **Viewport is document data.** Pan/zoom is stored as `viewport` and passed to React Flow as `defaultViewport`; the canvas remounts per document id, so a new document is measured from scratch. Fit view and Center selected call the React Flow instance directly and never mutate the graph.
- **Issues are one authoritative check.** After 350 ms without an editor change, the hook sends the current document to `workflow_check` and renders the single returned issue with its severity, title, message, suggestion and node id. The Run/Simulate path still calls backend validation, so a stale or absent panel can never permit an invalid run.
- **Runtime status is scoped to its document.** The controller's status is global, but the page shows active nodes, branch, trace and the simulation banner only when `workflowId` matches the open document (or no document is open). A newly created blank workflow therefore starts at Idle rather than inheriting the previous workflow's result.
- **A new blank workflow is a draft.** `workflow_new` only mints a document in memory; the editor marks it unsaved until Save writes it. Templates and imports are persisted before they are shown as clean.

## Dashboard and workflows

- Dashboard layout is a presentation concern. It reads status through shared hooks and never starts work itself; the emergency-stop control calls the same commands the tool pages use.
- The Workflow card shows the real runner state, the workflow name, completed nodes and any failure message. It offers Stop while a run is active and never fabricates history.
- Future customizable dashboards should store layout as data (a list of widget ids and positions) in settings, separate from any workflow definition. A dashboard widget can request a run through the same command the builder uses, but layout changes never alter a running workflow.

## Extending

- New automation types should add a trait alongside `MouseInput`/`KeyboardInput` and a module under `src-tauri/src/`, rather than changing an engine.
- Platform-specific code belongs behind `input/` or `keyboard/`, never in an engine.
- New workflow node kinds belong in `workflows/model.rs` (with a default and an inspector panel) and `workflows/validate.rs` (with a resolved `PlannedAction`), not in the executor's match as an afterthought. The executor switch is exhaustive, so adding a kind forces every decision to be made.
- Triggers, node duplication and multi-select are editor and validation work; they should extend the existing cursor program rather than add a second executor.
- Recording is behind `InputCapture`/`CaptureFactory`. Adding macOS or Linux capture means one new implementation of that trait; nothing in the recorder core imports a platform API.

## 4A.1 press-time coordinate revalidation

`GuardedMouse` and `GuardedMacro` retain the last `CoordinateSpec::Window` for a run. `click` and
`mouse_down` resolve it again against the current client origin, reposition the cursor, verify the
observed cursor equals the resolved physical point, and repeat the target foreground/ownership
checks immediately before `SendInput`. The earlier move is still useful for path semantics, but it
is no longer trusted as the press location. Screen-relative and current-cursor paths are unchanged.
A target that moves after the final check can still change where the OS delivers the press; that
user-mode race is documented rather than hidden by a sleep or offset.

## Phase 4A.6A: fake-device acceptance harness

`src-tauri/src/acceptance.rs` is a `#[cfg(test)]` module. It drives the real `run_plan` executor,
`InputSafety::guard_macro`, `InputLease` and `Control` cancellation through a fake `MacroInput`
and a synthetic `WindowProbe`. A closed registry of ten scenario IDs is the only entry point; no
caller supplies coordinates, paths, targets or payloads. The module is absent from normal builds,
and a source-scan test confirms it never names the native device factory or a process spawner.
This is source-level isolation, not a sandbox.

No production file changed. Real OS delivery is **NOT TESTED**. See
[`docs/PHASE_4A_6A_ACCEPTANCE_DESIGN.md`](docs/PHASE_4A_6A_ACCEPTANCE_DESIGN.md).
