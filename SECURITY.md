# Security

## What the app does

Universal Desktop Automation sends synthetic mouse and keyboard input to the currently focused window on the user's own machine, and registers global shortcuts for the emergency stop, the recording control and Start/Stop/Toggle actions for the Auto Clicker, Key Presser, macro playback and Workflow Runner. Up to thirteen optional bindings can be configured; only the emergency stop is mandatory. It can optionally lock input to one selected window for the current session. It also installs low-level input hooks for the length of a recording session you start. That is its entire external effect.

## What it does not do

- **No network access.** There is no HTTP client, no updater, no analytics and no telemetry. The production build's CSP is `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src ipc: http://ipc.localhost`, which blocks remote fetches from the webview.
- **No accounts, no cloud, no AI features.**
- **No scripting.** There is no embedded scripting language. The workflow engine walks a fixed set of typed nodes and named ports; no automation file is executed as code. Macro and workflow files are data only.
- **No process injection, no hooks, no anti-cheat bypasses.** Input is plain `SendInput` (Windows), CoreGraphics (macOS) or XTest (X11). The app does not read other processes' memory or inject code.
- **No background-window targeting.** Input goes where the OS sends it: the focused window. Target lock can refuse an action, but it never injects into a window that is not foreground.

## Local data

- Settings live in one JSON file in the app config directory (`dev.uda.desktop/settings.json`): tool defaults, hotkey text, reduced-motion preference. Target-window selection is deliberately **not** saved: it lives in memory for one app session only, because a stored HWND can be reused by a different window after a restart.
- Saved macros live beside it in `dev.uda.desktop/macros/<id>.json`, and saved workflows in `dev.uda.desktop/workflows/<id>.json`, one file each. They contain only the data you chose to save.
- Files are written atomically (temp file then rename). A corrupt settings file is copied to `settings.json.corrupt` before defaults are used, so a later save cannot silently destroy the previous hotkeys and selections; startup still proceeds.
- No logs are written in production, and no keystrokes or click positions are recorded except during a recording session you start. The only counters are counts of accepted actions during a run, held in memory.

## Macro recording and playback

- **Explicit sessions only.** Recording starts from a button or the recording shortcut, shows a live indicator, captures one session at a time and stops when the app closes. There is no hidden monitoring, no autostart and no background capture.
- **In memory until saved.** A finished recording stays in the app's memory until you save it. There is no automatic save, and starting a new recording is refused while an unsaved one is waiting.
- **Macros are data, not code.** A macro file is a versioned JSON list of typed events. Playback interprets five fixed event kinds; no field in the file can execute anything, add a loop or address another process.
- **Synthetic input is ignored.** Windows marks injected events, and the recorder drops them, so playback cannot record itself. A test-only environment variable (`UDA_TEST_RECORD_INJECTED=1`) disables that filter for the desktop harness, which has no physical mouse; it is never set by the app, and the shared input lease still makes recording and playback mutually exclusive while it is on.
- **No network.** Recordings, like settings, never leave the machine.
- **Import is bounded and validated.** Import rejects oversized files, unknown schema versions, malformed JSON, unknown keys, impossible sequences and path-like ids, and assigns a new id so it can never overwrite an existing macro.
- **Sensitive input cannot be detected reliably.** The app has no cross-application way to tell a password field from any other field, so it does not claim to. Keyboard recording can be turned off for that reason, which also avoids installing a keyboard hook at all.

## Workflow files and execution

- **Workflows are data, not scripts.** A workflow is a versioned JSON document of typed nodes and edges. The executor knows ten node kinds, including Start and End; an unknown `type` fails to deserialise, and no field can execute code, read a file, open a URL or address another process.
- **Workflow variables are local data.** A schema-2 workflow can declare up to 16 typed Number, Boolean or String variables. Set, Increment and Condition nodes only read and write that run's own map; there are no expressions, environment lookups, file reads or network access.
- **A workflow can only reference a saved macro by id.** The id is validated as a file-name stem, the macro is loaded through the same store the Macro Recorder uses, and it must pass macro validation before the run. A missing or invalid macro fails the run on that node before any input is sent.
- **Import is bounded and validated.** Workflow import rejects oversized files (over 512 KiB), unknown schema versions, malformed JSON, unknown node types, duplicate or invalid node ids, path-like ids and non-finite positions. It always assigns a new id, so it cannot overwrite an existing workflow, and nothing is written before validation passes.
- **Drafts are allowed; execution is not.** Saving checks the file shape only, so a half-built workflow can be kept. Running additionally requires exactly one Start and one End, a connected graph with valid named ports, and valid node configuration. Loops must have one Body back-edge and one Exit, and execution is bounded by 1000 iterations, 100 000 steps and one hour.
- **A run owns input exclusively.** The workflow holds the shared input lease for its whole duration, so the Auto Clicker, Key Presser, Macro Recorder and macro playback are all refused while it runs, and the workflow itself is refused when any of them runs. Run Macro nodes reuse the macro engine inline and never acquire the lease again.
- **Simulation sends nothing.** A dry run builds the same validated plan but creates no input device, acquires no input lease and runs no safety preflight. Mouse Click and Key Press are simulated actions; Run Macro is recorded without calling the playback engine. It therefore cannot weaken the real path: it never owns input, and a real run still takes the lease and passes every target-lock check. Simulation is still mutually exclusive with a real run through the one active-run slot.
- **Templates and imports are validated data.** The four built-in templates are static local documents, never fetched. Creating one uses the same save validation as any editor document, assigns a fresh id and cannot overwrite an existing file. Import assigns a new id and writes nothing until parsing and shape checks pass.
- **Stopping releases input.** Stop, emergency stop, a failed node and normal application exit release every key and mouse button the workflow pressed, in reverse order, through the same ownership rules as the other engines. A forced kill still cannot be handled.
- **The execution timeout is bounded in code, not configuration.** The one-hour limit is a constant checked at every step; a simulated clock is used only by tests, and no user setting can lower or remove the production bound.
- **No network and no telemetry.** Workflows are local files and never leave the machine.

## Privileges and scope of input

- The app runs with the privileges of the user who starts it. Input is subject to UIPI, so it cannot reach elevated windows from a normal-privilege process.
- The app can only affect the machine it runs on, and only while the user has started a run or pressed a hotkey.
- The emergency stop stops every automation (both tools, macro playback, recording and a running workflow), releases any key or button the engines still own, and is registered before every other binding. A rejected shortcut change leaves the previous working set registered; if restoring that set also fails, the emergency stop is registered on its own rather than losing global protection.
- Global shortcuts are triggers, not a target lock by themselves. They start the same automations the buttons do. A shortcut start first waits for its own modifier and main keys to be physically released, so the target cannot inherit Ctrl/Alt from the chord; the wait is bounded and aborts with no input if the keys stay down.
- **Target lock is optional and fail-closed.** When enabled, every press checks the selected window's identity and foreground ownership, and every click point also checks its bounds and topmost owner. A mismatch refuses or stops the run, releases automation-owned input and the lease, and reports the reason. It never continues in unlocked mode and never steals focus. The lock is session-only and Windows-only.
- **Window-relative coordinates have no absolute fallback.** A stored `window` point is resolved against the live client rectangle only while the selected window still has the same identity and foreground ownership. A missing, minimized, replaced, covered or resized-out point refuses the action. Empty geometry and 32-bit addition overflow are rejected, not clamped. Existing documents with no mode remain physical screen coordinates; the app does not silently reinterpret them.
- **Relative recording fails closed.** The recorder converts a physical point to a client offset only while the target is live and foreground. If the pointer leaves the client area or the target disappears, the session fails instead of storing a screen point as if it were relative. The recorded event carries the coordinate mode explicitly, so replay and export preserve it.

## Guard rails

- **One input owner.** A shared lease prevents the Auto Clicker, Key Presser, macro playback and a workflow run from sending input at the same time, and refuses a recording session while any of them runs, which avoids interleaved, unpredictable input and keeps a recording free of synthetic events.
- **One process owns the session.** On Windows, a named mutex makes a second launch exit after asking the existing window to come forward, so two copies cannot hold independent input leases or fight over the same global shortcuts. The check fails open if the Windows object cannot be created; the non-Windows path is unverified.
- **The emergency stop has a fallback.** If the OS refuses the configured emergency shortcut, the app registers the emergency stop alone, then the built-in `Ctrl+Alt+Shift+Pause`, and reports each refusal. A refused change never silently removes global protection while a working fallback exists.
- **Explicit key ownership.** Every key the engine presses is released exactly once, in reverse order, on completion, cancellation, emergency stop, error and normal application exit. A forced kill cannot be handled; see README limitations.
- **Validation on both sides.** Limits (interval, hold, delay, repeat count, coordinate integers) are enforced in the UI and again in Rust, because the frontend is not trusted.
- **Bounded hotkey grammar.** Shortcut text is parsed against a small explicit key list, so a settings file cannot register arbitrary keys. Empty optional bindings are skipped and an empty emergency stop is rejected.
- **Target identity is not a title.** The lock captures HWND plus the owning process ID and process creation time. A closed window, a reused handle or a replaced process fails the check; the title is shown for the user, not trusted for identity.
- **Held input is rechecked.** Keyboard holds, macro waits and workflow delays poll the target policy, so focus loss ends the run promptly and every key the run pressed is released in reverse order. Releases are not gated by the policy: they must reach the OS even when the target has gone.
- **Selections are ids and are re-checked.** A macro or workflow shortcut stores the saved id, not its name, and the item must still load and validate before a run. A missing, renamed or deleted item produces an error and no input; it never falls back to the last opened file.

## Release build and installer

- **The Windows installer and executable are unsigned.** This project has no code-signing certificate, so Windows SmartScreen warns on first run and there is no signature to verify provenance against. Treat a binary as trustworthy only if you built it yourself or trust the source it came from; nothing here claims otherwise. Signing, an update channel and reproducible-build verification are not implemented.
- **There is no auto-update and no network client**, so the app has no update channel that could be redirected. Upgrading means installing a new build over the old one.
- **Per-user install, no elevation.** The NSIS package installs under `%LOCALAPPDATA%\Universal Desktop Automation` with a Start Menu shortcut and does not request administrator rights. The uninstaller removes the program files, the shortcut and its uninstall entry but **keeps** `%APPDATA%\dev.uda.desktop`, so uninstalling is not a data wipe; delete that folder by hand to remove settings and macros. Measured with 52 data files: every SHA-256 hash was identical before install, after install, after running the installed build, after uninstall and after reinstall.
- **WebView2.** If the runtime is missing, the installer downloads Microsoft's bootstrapper. That is the only network access in the product, it happens at install time, and it is performed by the installer rather than the app.
- **Capabilities are minimal.** The main window is granted `core:default` plus the four `global-shortcut` permissions (register, unregister, is-registered, unregister-all). There is no filesystem, shell, HTTP, dialog or process plugin, so the webview cannot read or write files: macro, workflow and settings files are written only by Rust commands, under the app config folder, with ids validated as file-name stems and atomic replaces.
- **The CSP is the same in release**: `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src ipc: http://ipc.localhost`. Inline styles are allowed for the UI; scripts, frames and remote connections are not.
- **Export writes a copy to the download folder.** The UI hands the JSON to the webview's download handling, so an exported file lands in the system download folder rather than being written by a native command. It never overwrites a saved macro or workflow.

## Test-only surfaces

The desktop acceptance harness (`.uda-test/`) launches the app with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` so it can drive the webview over the devtools protocol. The same variable works for a packaged build, which is how release-mode acceptance was run; it is set only by the harness, and neither the app nor its installer ever sets it. Do not distribute a build launched with that variable, since any local process could then drive the UI.

The harness may also set `UDA_TEST_RECORD_INJECTED=1`, which makes the recorder accept synthetic input so recording can be exercised on a machine with no physical mouse. It affects capture only, is never set by the app, and prints one line to stderr when active. Do not ship or run a build with it set: recorded macros would then include input produced by other automation.

The harness sends real synthetic input to its own test windows. Never point it at other applications, games or windows containing sensitive data.

## Development MCP

`tools/uda-dev-mcp/` is a local, development-only MCP server. It is a separate Node package and is
not included in the application, the installer or the user profile.

- **stdio only, no listener.** Freebuff starts it as a child process and speaks MCP over stdin/stdout.
  There is no HTTP endpoint, no remote access and no background daemon.
- **Six fixed tools, no shell.** The tools can read app status, validate a bounded workflow, run an
  allowlisted scenario, read evidence by run ID, measure the app process and stop its own run. There
  is deliberately no command runner, arbitrary CDP evaluation, file browser, process killer or
  input-injection tool.
- **The app must already be running.** The MCP does not launch or terminate the app or the target,
  and it does not accept a PID, HWND or screen coordinate. It refuses to attach to a process whose
  executable or creation time does not match the app's own `app_info` report.
- **Synthetic profile only.** A test run is refused unless the app reports a data root inside
  `.uda-test/` or `tools/uda-dev-mcp/work/`. The real `%APPDATA%\dev.uda.desktop` profile is refused
  before a scenario starts. `UDA_TEST_DATA_DIR` is compiled into debug builds only.
- **Paths are checked by real identity.** Evidence and profiles are written only under the MCP's own
  roots. Traversal, absolute paths, symlinks and junctions that escape those roots are rejected.
  Evidence is limited to 256 KiB per run and is ignored by git. The MCP never reads private backups
  or user macro contents.
- **Bounded output.** Text and structured results are limited to 64 000 characters; an oversized
  result becomes a short preview with the run ID. A workflow document is limited to 512 KiB.
- **No process ownership is assumed.** Cleanup stops only the active MCP workflow and releases the
  lock recorded in that MCP session. It refuses to close the app because the MCP did not launch it.
  A restarted MCP cannot claim an earlier process or run.
- **No real-input tool.** The former `real-branch-true` scenario is retired before target access.
  The MCP can read state, validate and simulate only; it has no scenario that sends OS input,
  accepts a coordinate, raises a window or starts an automation engine.

This is still a debug surface: the devtools port lets a local process drive the debug app, and the
MCP tools let a trusted MCP client run bounded scenarios. Do not install this package into a
production environment, expose its stdio transport over a network, or point the harness at private
windows. The production installer contains none of it.

## Reporting

This is a local-only utility with no server component. If you find a security issue, open an issue describing the impact and reproduction steps without including personal data.

## 4A.1 preflight tickets and press-time checks

Real-input acceptance requires a one-use ticket bound to the scenario, action, target
HWND/PID/creation-time/title and intended client coordinate. Tickets expire after 15 seconds and
are consumed before the action; failed, stale, mismatched and reused tickets are refused. This is
separate from the application's own immediate foreground, identity, cursor and point-ownership
checks. A successful preflight is never standing authorization. The remaining race between the
final user-mode check and OS input delivery is unavoidable and is called out in the acceptance
record.

## 4A.4 fail-closed harness boundary

Phase 4A.3's sender-level ticket checks were not sufficient: the senders contained both
authorization and native dispatch, and a non-terminating PowerShell parameter-binding error let
execution continue. Three keyboard chords reached an unrelated foreground window. The original
evidence is preserved in `.uda-test/evidence/phase4a3-negative-test-incident.log` and the incident
record is `.uda-test/INCIDENT.md`.

The replacement boundary is structural, not a preference setting:

- **Authorization cannot dispatch.** `AcceptanceTicket.ps1` and `AcceptanceAuthorization.ps1`
  contain no native input declarations. They return a structurally validated authorization result
  and mint/consume a one-use ticket. Missing scenario, missing action, malformed JSON, cancellation,
  expiry, target/coordinate mismatch and exceptions all return explicit refusals.
- **Execution cannot dispatch without the result.** `AcceptanceExecution.ps1` requires the full
  authorization envelope, a consumed ticket, a live target recheck, cancellation state, a valid
  payload and an explicitly injected adapter. It marks the authorization before one dispatch
  attempt and has no input in cleanup code.
- **The PowerShell native adapter was removed in 4A.5-F.** `NativeInputAdapter.ps1`,
  `Invoke-GatedInput.ps1` and the Node adapter that invoked them are gone. The seven former sender
  files, `Activate.ps1`, `PositiveClick.ps1`, `EmergencyBurst.ps1` and `HeldKeyTest.ps1` remain
  terminal retirement shims with no native code. There is no supported PowerShell input path.
- **The retained execution test is mock-only.** The authorization and fail-closed suites use
  `tests/MockInputAdapter.ps1`. Static checks reject native APIs and any reference to the removed
  production adapter or entrypoint. The exact Phase 4A.3 binder shape and a separate non-terminating
  error both require zero mock dispatches.
- **Recovery remains narrow and import-safe.** `ReleaseKeys.ps1` has no parameters and can send
  only fixed key-up events for Control, Shift, Alt, LWin, E, H and K. Dot-sourcing it defines the
  function but sends nothing. It cannot send a key-down, pointer event, shortcut, custom payload or
  target-directed input.
- **Debug transports are restricted.** `cdp.mjs` has no generic JavaScript evaluation and no UI
  input command. It exposes fixed state/text/wait/screenshot/navigation commands plus six named app
  operations; the development MCP uses those operations for state, validation, simulation, stop
  and unlock. `App.ps1` is read-only except for fixed page navigation. `DriveApp.ps1`, the historical
  soak/cancel runners and `acceptance.mjs` are terminal retirement shims. Neither CDP nor UIA is a
  security boundary against a developer who can edit files or invoke OS APIs directly.

No live acceptance was run in Phase 4A.4, 4A.5 or 4A.5-F. The app's Rust guards were audited
read-only and were not weakened. A future live session requires the checklist in
`.uda-test/LIVE_ACCEPTANCE.md` and a new design that exercises the Rust path directly.

## 4A.5-F native-dispatch retirement

The Phase 4A.5-R review found that the PowerShell adapter used primary-screen coordinates for a
virtual desktop and checked target ownership only once before multi-event sequences. It also found
that a null adapter result could be reported as a successful dispatch, that the adapter accepted
arbitrary global chords, and that the direct harness did not inherit the application's Rust lease.

The remediation did not patch those semantics in place. Option C removed the duplicate engine:

- `NativeInputAdapter.ps1` and `Invoke-GatedInput.ps1` are deleted. The Node adapter and its tests
  were deleted with them. No production entrypoint, test scenario or supported script sources a
  native input declaration.
- `AcceptanceExecution.ps1` is retained only as an input-free contract used by
  `tests/MockInputAdapter.ps1`. It now requires a typed adapter result (`Ok`, action, delivered
  count), rejects null/false/wrong-action results, records explicit stages, and reports a
  pre-adapter exception as not attempted. A successful adapter result is not target-delivery proof.
- Scalar authorization fields are explicitly type-checked, so arrays cannot pass string, numeric
  or coordinate validation. Combination payloads are restricted to an explicit acceptance
  allowlist; dangerous global shortcuts cannot be authorized.
- The remaining focus-changing helpers are excluded from supported live acceptance and documented
  as historical/diagnostic. They are not called by an input path.
- Real input remains in the application's Rust path. Future acceptance must use that path, not a
  new PowerShell bridge. No such live flow was implemented or executed in this phase.

## 4A.6A fake-device acceptance

- The acceptance harness is test-only (`#[cfg(test)]`) and runs only fixed scenarios through a
  fake input device and synthetic window probe. It cannot construct a native input backend, a
  PowerShell sender or a process spawner, and it adds no Tauri command, MCP tool or background
  process.
- Its verifier rejects missing, extra or reordered events, wrong coordinates or target, unreleased
  input and contradictory results. Negative tests corrupt evidence on purpose.
- Known gaps: the `TIMED_OUT` state is unreached (no clock), and `cancel-during-hold` is not a real
  cancel, because the executor checks stop only before a press.
- No real input was generated. Real OS delivery is NOT TESTED.
