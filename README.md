# Universal Desktop Automation

A free, open-source, lightweight desktop automation utility for Windows, macOS and Linux. Built with Tauri 2 (Rust backend) and React + TypeScript. No Electron, no account, no telemetry, no cloud, no AI features.

## Status: Phase 4A window-relative automation — implemented, built and desktop-tested (Windows)

| Area                    | State                                                                                                                            | Verified on Windows |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Dashboard               | Working: real status for both tools, active indicator, emergency-stop control, no fabricated history                             | Desktop-tested      |
| Auto Clicker            | Working: left/right/middle, interval, fixed count or continuous, start delay, current, screen-absolute or window-client position | Desktop-tested      |
| Key Presser             | Working: single keys and modifier combinations, interval, hold, start delay, fixed count or continuous, live counters            | Desktop-tested      |
| Global hotkeys          | Start, Stop and Toggle for each tool, selected macro/workflow, recording and emergency stop; validated and persisted             | Desktop-tested      |
| Input safety            | Shortcut-release barrier; optional session target lock with client-area resolution checked before every action                   | Desktop-tested      |
| Shared input lease      | Only one automation may send input at a time; a conflicting start is rejected with an explanation                                | Desktop-tested      |
| Settings                | `schemaVersion` 4 with migration from Phase 1, 2A and 3A; hotkeys, selections, tool defaults, reduced motion                     | Desktop-tested      |
| Safety Center           | Informational                                                                                                                    | Desktop-tested      |
| Macro Recorder          | Record real mouse and keyboard input, edit the timeline, save locally, replay with speed, repeats and pause/resume               | Desktop-tested      |
| Macro library           | Save, open, rename, duplicate, delete, export and import versioned macro JSON files                                              | Desktop-tested      |
| Windows installer       | NSIS per-user installer and standalone release executable, unsigned; final package hash-verified and install/uninstall checked   | Desktop-tested      |
| Visual workflow builder | Drag-and-drop canvas, palette, inspector, local library, import/export, Fit view, Center selected and bounded Undo/Redo          | Desktop-tested      |
| Workflow templates      | Four local templates create new, editable schema-2 workflows; nothing runs or overwrites an existing workflow                    | Desktop-tested      |
| Workflow variables      | Number, Boolean and String variables with initial values, Set/Increment nodes and type-checked comparisons                       | Desktop-tested      |
| Workflow branches/loops | Condition nodes with True/False ports; counted and while loops with a structured body; bounded nesting and iterations            | Desktop-tested      |
| Workflow execution      | Linear and graph runs of clicks, key presses, delays and saved macros; live values, current branch/loop and bounded trace        | Desktop-tested      |
| Workflow simulation     | Dry run of the real graph engine: conditions, loops, variables and trace, with no OS input and no input lease                    | Desktop-tested      |
| Workflow issues         | Authoritative pre-run checks with severity, node name, explanation, suggested fix and jump-to-node                               | Desktop-tested      |
| Release hardening       | Single instance, corrupt-settings recovery, built-in emergency fallback, accessible shell; uninstall retains user data           | Desktop-tested      |
| Release readiness       | Final installer installed and exercised; payload matches the tested release executable; user data retained                       | Personal beta       |
| Development MCP         | Local stdio server with six bounded tools; debug-only, disposable profile, no input injection of its own                         | Desktop-tested      |

Terminology used in this repository:

- **Unit-tested** — covered by `cargo test` or `npm test` with a fake input device.
- **Desktop-tested** — exercised against the real desktop application with real OS input, on Windows 11.
- **Unverified** — implemented but not exercised on hardware.

Phase 3B.1 added schema-2 workflows: typed variables, Condition nodes and bounded Loop nodes. Phase 3B.2 adds four local templates, bounded Undo/Redo, a Workflow Issues panel, Fit view/Center selected, and a dry-run mode that uses the same Rust graph engine without sending input. Phase 3C hardens the installed release: one instance per session, recovery of a corrupt settings file, an emergency-stop fallback when the configured shortcut is refused, an accessible app shell, and an installer lifecycle that leaves every saved file untouched. The final package was built from commit `aa80503`, installed, exercised against controlled Windows targets, uninstalled and reinstalled; all 52 saved-data hashes were unchanged after the restored test selection. Real-Windows acceptance is recorded in [.uda-test/README.md](.uda-test/README.md), including exact target-side input counts, simulation cancellation, deterministic timeout tests, 50/100-node measurements, restart persistence, installer retention, the final installer gate and the resource runs.

Phase 3D adds a **development-only MCP server** under [`tools/uda-dev-mcp/`](tools/uda-dev-mcp/README.md). It is a separate private Node package, not part of the app or installer. It exposes six fixed tools for inspecting the debug app, validating a workflow with the Rust planner, running bounded acceptance scenarios, reading evidence and resource measurements, and cleaning up its own run. It never launches or kills the app, accepts no shell command or screen coordinate, and refuses the real profile. Freebuff discovers it from [`.agents/mcp.json`](.agents/mcp.json) in a new trusted session. The MCP's own tests and measurements are recorded in its developer guide; the live acceptance results are in [.uda-test/README.md](.uda-test/README.md).

Phase 4A adds one shared, fall-closed coordinate resolver for the Auto Clicker, macro player and workflow Mouse Click nodes. Existing saved automations keep their physical screen pixels (the missing mode defaults to `screen`); new automations can store a `window` mode whose X/Y are offsets from the locked target's client-area origin. The resolver re-reads the client rectangle and foreground identity immediately before every move, rejects out-of-bounds or overflowing points, and never falls back to absolute input when the target is missing. The desktop acceptance run moved the approved target and observed the same client `(100,100)` click at both physical positions, then completed a five-click relative workflow; see [.uda-test/README.md](.uda-test/README.md#phase-4a-window-relative-acceptance-windows).

Phase 4A.5-F removes the redundant PowerShell native-input engine. The adapter and its gated entrypoint are gone; only the application's Rust guarded path can send input. The acceptance harness now keeps an input-free mock contract for regression tests and documents a future Rust-path live design rather than maintaining a second, weaker dispatcher. The app's production behavior is unchanged.

See [ROADMAP.md](ROADMAP.md) for what comes next, [ARCHITECTURE.md](ARCHITECTURE.md) for the code layout, [DESIGN.md](DESIGN.md) for the HUD design tokens and component rules, [PLATFORM_SUPPORT.md](PLATFORM_SUPPORT.md) for per-OS behaviour, and [SECURITY.md](SECURITY.md) for what the app does and does not touch.

## Development setup

Requirements:

- Node.js 20+ and npm
- Rust stable (1.85+)
- Platform prerequisites for Tauri 2: https://v2.tauri.app/start/prerequisites/
  - Windows: Microsoft C++ Build Tools and WebView2
  - macOS: Xcode Command Line Tools
  - Linux: WebKitGTK 4.1 and related packages (see Tauri docs)

```bash
npm install
npm run dev          # launches the desktop app (tauri dev)
```

Checks:

```bash
npm run typecheck    # TypeScript
npm run lint         # ESLint, zero warnings
npm run format:check # Prettier
npm test             # Vitest: UI state and validation
npm run build        # production frontend build
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

Real-OS tests and the desktop acceptance harness live in [`.uda-test/`](.uda-test/README.md).

### Development MCP

The MCP is a separate private package and does not affect the production frontend:

```bash
npm install --prefix tools/uda-dev-mcp
cd tools/uda-dev-mcp && npm test   # 41 unit/security tests, no app needed
```

It needs Vite and the debug build on a disposable profile; no MCP scenario sends input or needs a
target. Setup, the tool and scenario catalog, evidence locations and the trust boundary are in
[`tools/uda-dev-mcp/README.md`](tools/uda-dev-mcp/README.md). The current suite is 301 Rust tests,
153 frontend tests and 41 MCP tests.

## Install on Windows

Requirements: Windows 10 or 11 (x64), and the WebView2 runtime. Windows 11 and up-to-date Windows 10 already have WebView2; the installer downloads the Microsoft bootstrapper if it is missing, so that first install needs an internet connection.

```
src-tauri/target/release/bundle/nsis/Universal Desktop Automation_0.1.0_x64-setup.exe
```

- **The installer is unsigned.** There is no code-signing certificate, so Windows SmartScreen shows "Windows protected your PC" the first time. Choose **More info → Run anyway** only if you built the installer yourself or trust where it came from. Nothing in this repository claims the binary is signed or trustworthy.
- It installs per user, without administrator rights, to `%LOCALAPPDATA%\Universal Desktop Automation`, and adds a Start Menu shortcut. There is no automatic update and no background service.
- Uninstall from Settings → Apps, or run `uninstall.exe` in that folder. **Uninstalling leaves your data in place** (settings and saved macros, see below), so a reinstall finds them again. Delete that folder by hand if you want the data gone.
- Upgrading is installing over the old version: the settings file and the macro library are outside the install folder and are not touched.

Data locations:

| What                                      | Path                                               |
| ----------------------------------------- | -------------------------------------------------- |
| Settings (hotkeys, tool defaults, motion) | `%APPDATA%\dev.uda.desktop\settings.json`          |
| Macros (one JSON file each)               | `%APPDATA%\dev.uda.desktop\macros\`                |
| Workflows (one JSON file each)            | `%APPDATA%\dev.uda.desktop\workflows\`             |
| Exported macros and workflows             | Your browser download folder, normally `Downloads` |

The application identifier `dev.uda.desktop` is what these paths derive from; changing it would orphan existing data, so it is stable.

## Using the Auto Clicker

1. Open **Auto Clicker** and choose the button, interval and repeat mode.
2. Press **Start**. Clicks go to whatever window has focus (or to fixed coordinates).
3. Press **Stop**, or the emergency-stop shortcut (default `Ctrl+Alt+Shift+Pause`, changeable in Settings), to halt immediately.

## Using the Key Presser

1. Open **Key Presser** and type a key or combination: `E`, `Space`, `F5`, `Ctrl+S`, `Ctrl+Shift+H`.
2. Set interval, hold duration, optional start delay and a fixed count or continuous mode.
3. Press **Start** with the target window focused, or use the toggle hotkey (default `Ctrl+Alt+F2`).
4. Press **Stop** or the emergency-stop shortcut. Every key the run pressed is released in reverse order, including on cancellation and on app exit.

Modifier combinations press modifiers first, then the main key, and release in reverse order. A normal press is always followed by a release, so a tap never turns into a held key.

## Using the Macro Recorder

1. Open **Macro Recorder** and press **Record**. Leave **Record keyboard input** on to capture keys, or turn it off to record mouse-only (recommended for anything that might involve a password field).
2. Work normally in the target window. The recorder shows a live event count and timer.
3. Press **Stop recording**, or the recording shortcut (default `Ctrl+Alt+F3`). Your own stop keystroke is never recorded.
4. Press **Review N events** to load the recording into the editor. Nothing is on disk yet.
5. Edit the timeline: change a delay, relabel, insert, reorder or delete events. Invalid sequences are explained and block playback.
6. Press **Save** to store the macro, then **Play** to replay it against the focused window.

Pause takes effect between events. Stop and the emergency-stop shortcut release everything playback is holding.

## Using the Workflow Builder

1. Open **Workflows** and press **New** for a blank Start and End, or **Templates** for a small gallery: Simple click loop, Keyboard sequence, Conditional action and Counter-based repetition. A template is local data, gets a fresh workflow id and is saved immediately; nothing runs and no existing workflow is overwritten.
2. Declare variables in the **Variables** panel when a workflow needs to remember values: Number, Boolean or String, each with an initial value. Up to 16 per workflow.
3. Add nodes with the palette above the canvas: **Click**, **Press keys**, **Wait**, **Run saved macro**, **Store a value**, **Add to a number**, **If this is true** and **Repeat**. Select a node to edit it in the inspector. Required fields are marked, and the controls explain their units, defaults and any contextual warning.
4. Connect named ports, not anonymous dots: an ordinary node has **Next**, a **Condition** has **True** and **False**, and a **Loop** has **Body** and **Exit**. Every path through the body must return to the Loop’s **Body** input; **Exit** continues after it. **Fit view** frames the whole graph and **Center selected** brings the selected node back.
5. Set fixed physical coordinates for clicks, or a key/combination with a hold and repeat count. Conditions compare typed values, and loops run a fixed count or while a condition stays true. A Run Macro node uses a macro from your saved library.
6. Use **Undo**/**Redo** (or Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y outside text fields) for node additions, deletions, moves, connections, disconnections and inspector edits. History is bounded to 100 steps and is cleared when another workflow is opened; runtime state is never part of it.
7. The **Workflow issues** panel checks the current graph, including unsaved edits, before Run or Simulate. Each row gives a severity, the node, a plain-English explanation, a suggested fix and **Select this node**. The Rust validator remains authoritative; the panel cannot make an invalid graph runnable.
8. Press **Save** at any point: an unfinished workflow is kept as a draft. **Simulate** follows the same conditions, loops, variables and trace without sending any mouse or keyboard input; **Run** executes for real and only starts when the whole graph is valid.
9. While a run is active the current node is highlighted; the panel shows progress, live variable values, the last branch or loop, and a bounded execution trace. **Pause** takes effect at the next node boundary (or between a macro node’s own events); **Stop** and the emergency-stop shortcut release every key and button the run pressed.

A running workflow owns input for its whole duration, so the Auto Clicker, Key Presser, Macro Recorder and macro playback are refused until it stops. Simulation does not take that lease and never sends input. Without target lock, fixed coordinates hit whatever is at that screen point if a window moves; turn on Input safety to make that a refusal instead.

## Using global shortcuts

Open **Settings → Global hotkeys**. Each tool has its own **Start**, **Stop** and **Toggle** binding, recorded by pressing the combination rather than typing it.

- **Start** only starts an idle tool. Pressing it again while a run is active does nothing.
- **Stop** only stops a running tool and never starts one.
- **Toggle** starts when idle and stops when running.

For macro playback and workflows, choose a saved item in the same section. The shortcut starts exactly that saved macro or workflow, even when this window is in the background. If the item was deleted, the shortcut reports an error in Settings and starts nothing; it never falls back to whatever was opened last.

Optional Start and Stop actions ship unassigned, because adding more `Ctrl+Alt+Fn` defaults would collide with common Windows shortcuts. The established toggles and the emergency stop keep their defaults. Leave a binding empty to disable it, or use **Clear**. A rejected change leaves the previous working set registered, including the emergency stop.

Start and Toggle wait for the shortcut's own keys to be released before the first automated key or click. Otherwise `Ctrl+Alt+F6` could start an `E` presser while Ctrl and Alt are still down, and the target would receive `Ctrl+Alt+E`. The wait is bounded at 1.2 s: if the keys stay down, nothing is injected and the app reports which shortcut timed out. Stop cancels a start that is still waiting.

## Using input safety

**Settings → Input safety** can lock every automation to one window. Pick a window, then **Lock to selected window**. While locked:

- The window must still exist with the same handle, process and process creation time.
- It must be the foreground window; the app never focuses it for you.
- For a click, the point must lie inside that window and no other window may cover it.
- If any check fails, the start is refused or the run stops with a clear reason. The app never falls back to unlocked behaviour.

The lock is session-only. A Windows handle can be reused after the app or target restarts, so saving it would be a promise the app cannot keep. Recording is unaffected: it observes input and does not target a window.

Target lock does not make automation safe against every race. Windows can change focus between the final check and the input call; what the lock guarantees is that the check happens immediately before every press, and that a failure stops the run and releases what it owned.

## Macro limits

| Limit                     | Value                               |
| ------------------------- | ----------------------------------- |
| Events per macro          | 20 000                              |
| Delay between two events  | 10 minutes                          |
| Recording session         | 30 minutes, then it stops by itself |
| Macro file size           | 4 MiB                               |
| Playback repetitions      | 1–1000                              |
| Playback speed            | 0.1×–8× real time                   |
| Page size of the timeline | Only the rows in view are rendered  |

If the recorder cannot keep up, it counts dropped events and says so instead of silently producing an incomplete macro.

## Workflow limits

| Limit                     | Value                                                                    |
| ------------------------- | ------------------------------------------------------------------------ |
| Nodes per workflow        | 200                                                                      |
| Connections               | 400                                                                      |
| Variables                 | 16; names 32 characters; String values 200 characters                    |
| Condition                 | One True and one False connection; comparisons must use matching types   |
| Loop                      | Count 0–1000, while limited to 1000 iterations, up to 8 nested loops     |
| Run bounds                | 100 000 steps and 1 hour per run                                         |
| Delay node                | 10 minutes each, 1 hour in total per run                                 |
| Clicks per Mouse Click    | 1–1000, interval 0–60 000 ms                                             |
| Key repeats per Key Press | 1–1000, hold 0–3000 ms, interval 0–60 000 ms                             |
| Run Macro node            | repeats 1–1000, speed 0.1×–8×                                            |
| Workflow file size        | 512 KiB                                                                  |
| Path shape                | One Start, one End, joins allowed; only a Loop Body back-edge may repeat |

## Recording privacy

- Recording only runs during a session you start, and stops when the app closes.
- Events are held in memory until you save them; there is no automatic save and no autostart recording.
- Recordings never leave the machine, and the app has no network client.
- The app cannot reliably detect password fields in arbitrary Windows applications. Turn keyboard recording off for sensitive work; mouse-only recording is supported for exactly that reason.

## Hotkeys

| Action                                                  | Default                |
| ------------------------------------------------------- | ---------------------- |
| Emergency stop                                          | `Ctrl+Alt+Shift+Pause` |
| Toggle Auto Clicker                                     | `Ctrl+Alt+F1`          |
| Toggle Key Presser                                      | `Ctrl+Alt+F2`          |
| Start/stop recording                                    | `Ctrl+Alt+F3`          |
| Toggle macro playback                                   | `Ctrl+Alt+F4`          |
| Start and Stop for every tool, plus the workflow Toggle | Not assigned           |

All bindings are editable in Settings and are captured as a combination containing at least one modifier. They are validated before registration (grammar, duplicates, OS rejection), and a rejected change leaves the previous working set in place, so the emergency stop is never silently lost. Shortcut starts use the saved tool configuration; a selected macro or workflow is started with one repeat, normal speed and no start delay.

## Counter semantics

**Successful** counts actions whose full down/up sequence the OS input API accepted. It does **not** confirm that the target application acted on them; verifying delivery per action would need an acknowledgement the app does not have. **Failed** counts actions whose input call returned an error. A press interrupted by Stop during its hold is not counted.

Counters are read from the backend, which reports them once a run leaves `Running`, so the panel shows the live state during a run and the final counts when it stops. A single action already in flight when Stop arrives can still reach the target after counting stops: measured once each in the continuous-click test and the 106-cycle soak, the target logged one more click than the counter reported. Treat the counter as "events the OS accepted", not as an exact delivery receipt.

## Coordinate semantics (fixed position)

Fixed coordinates and the current cursor position are **physical screen pixels**, because the app is DPI-aware. On a display scaled above 100% (for example 125%), DPI-unaware tools report smaller numbers for the same point: at 125%, physical `(400,400)` is reported as `(320,320)` by those tools. Use physical coordinates when typing values.

## Release build checks (Windows 11, 1920×1080 at 125%)

Measured on the installed release build, not the development build:

| Check                                       | Result                                                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Cold launch to a window                     | 371 ms                                                                                                               |
| Launch to a usable webview                  | ~1.5 s (devtools endpoint answered at 1.55 s)                                                                        |
| Idle memory                                 | 5.5 MB app + ~150 MB over six WebView2 processes (357 MB working set)                                                |
| Idle CPU                                    | 0.312% of one core (5 s sample after Phase 3A.2, including the 2 s hotkey-status poll)                               |
| Release executable / installer              | 10.1 MiB / 2.3 MiB (10,550,784 / 2,435,968 bytes)                                                                    |
| Final installer                             | `Universal Desktop Automation_0.1.0_x64-setup.exe`; SHA-256 `ca65e727…ac0f6f`; unsigned                              |
| Installed payload                           | SHA-256 `6c9de977…ba006`; same size as the release executable; only the 3-byte bundle marker differs                 |
| All three automation tools, hotkeys, macros | Ran against controlled test windows; see [.uda-test/README.md](.uda-test/README.md)                                  |
| Hotkey-release barrier                      | No target input while shortcut modifiers were held; 1.2 s timeout refused with no key sent                           |
| Target lock                                 | Foreground-only checks, covered-point refusal, focus-loss release; see acceptance record                             |
| Close during playback with keys held        | Keys released in reverse order, process gone in 120 ms, nothing stuck                                                |
| Close during recording                      | Process gone in 123 ms, hooks removed, nothing written                                                               |
| Auto Clicker soak                           | 120 Start/Stop cycles, no clicks after the last stop, thread count stable                                            |
| Second launch while running                 | Exits in 105 ms with code 0; one process and one input lease remain                                                  |
| Install → run → uninstall → reinstall       | 52-file hash set matched after install, restored run, uninstall and reinstall (one external loss restored; see gate) |
| Emergency stop during a held key            | E released 69 ms after the chord (24 ms when using the built-in fallback)                                            |
| Focus loss during a held key                | E released 4 ms after the foreign window activated; run failed, lease reusable                                       |
| Close the app during a held key             | E released 39 ms after the close request; process exited, nothing left down                                          |
| 50 workflow opens / bounded action soak     | Main process stable; WebView2 memory partly retained (not a zero-growth result)                                      |

Limits of that evidence: one machine, one display scale, no code signing, and macOS/Linux were not built or run. Timing figures are measurements from single runs, not benchmarks.

### Final installer verification (Phase 3C gate)

The final NSIS package built from commit `aa80503` is **ready for personal beta** on this Windows machine. Its SHA-256 is `ca65e727032eac2badafa7eaa734ca2a27488a2200244ff0dce08fdaf8ac0f6f` (2,435,968 bytes, version 0.1.0, unsigned). The installed executable is 10,550,784 bytes, SHA-256 `6c9de97786e64950fffdb15de96c26c119d45c60a5b285faae3d037fb86ba006`; it differs from the tested release executable at exactly three bytes — the embedded `UNK` → `NSS` Tauri bundle marker — with every other byte identical.

It was installed silently, launched plainly without development tooling, and exercised against the controlled Windows target: Auto Clicker, Key Presser, macro playback, workflow runner, global Start/Stop, emergency stop, single instance, normal shutdown and held-key release all passed. Uninstall removed the program, Start Menu shortcut and uninstall entry while leaving the 52-file data folder untouched; reinstall restored the app and the same 52 hashes. During the first installed session, 40 workflow files were briefly absent while the acceptance backup/restore was moving them; the NTFS USN journal shows renames and **zero deletes**, the app's only delete path is one validated workflow id, and the final 52-file hash set matched. Full measurements and the qualified finding are in [.uda-test/README.md](.uda-test/README.md#phase-3c-final-installer-gate-windows) and [the P0 investigation](.uda-test/README.md#p0-data-integrity-investigation).

This is a personal-beta classification, not a general-availability claim. Still untested: a clean machine without WebView2 or an existing data folder, a second physical monitor and mixed-DPI setups, and a real screen reader. The package is unsigned and has no auto-update.

## Limitations

- The installer is unsigned and there is no auto-update; a new version has to be installed by hand over the old one.
- Single-instance protection is **Windows-only**. On macOS and Linux a second copy is not blocked in this phase, so do not run two copies against the same data folder.
- The first action after the app starts can be late: Windows pays a one-time initialisation cost for the process's first injected input. Measured once as a 248 ms hold where 50 ms was configured; every later action in the same session matched its configured hold within 1 ms.
- Tool pages poll the backend every 150 ms while a run is active and once a second while idle, so a run started by a global hotkey appears in the UI within about a second. An idle app is therefore not fully timer-free.
- The optional target lock is **Windows-only and session-only**. It is not persisted across an app restart, because a saved HWND can point at a different window by then.
- Target lock requires the selected window to be in the foreground. It never steals focus, never raises the window and never injects into a background window.
- A Windows focus change can happen between the last safety check and the input call. The window can therefore lose one action even with the lock on; the app stops and releases owned input at the next check.
- Locking is identity-based (HWND plus owning process and process creation time), not title-based. If the target is replaced or its process exits, runs are refused until you pick a window again.
- Fixed coordinates are physical screen pixels, including negative coordinates on monitors left of or above the primary display. Moving or resizing the target after recording can put a saved point outside it; those clicks are refused rather than clamped.
- Startup from a global shortcut waits up to 1.2 s for its own keys to come up. Holding them longer aborts that start with an error; the next press can start normally.
- Start/Stop/Toggle share the one input lease with the buttons and the emergency stop; a shortcut cannot start a second tool while another owns input, and the refusal names the current owner.
- Optional Start/Stop bindings are unassigned by default to avoid inventing conflicting Windows shortcuts. A combination already owned by another program is refused when saved, and the previous emergency stop stays registered.
- The selected macro or workflow id is stored, not its name. Deleting the saved item makes the shortcut report that it is no longer available instead of running something else.
- Input is sent to the focused window only. Background-window input is not implemented.
- Holding a key and pressing Stop releases it promptly, but an OS input call already in flight cannot be interrupted; there is no hard real-time guarantee on Windows.
- A forced kill (Task Manager "End task", `taskkill /F`) or a crash cannot release keys the app still holds. Use Stop, the emergency-stop hotkey, or close the window normally.
- If the OS refuses the configured emergency shortcut, the app falls back to the emergency stop alone and then to the built-in `Ctrl+Alt+Shift+Pause`, reporting the chain of failures. If even that is refused, there is no global stop until a working shortcut is chosen.
- A corrupt settings file is replaced by defaults for that session, and the bad file is copied to `settings.json.corrupt` first. Only one recovery copy is kept, so a second corrupt load before recovery overwrites it.
- The accessibility improvements are semantic (page-name announcement, keyboard skip link, labelled controls); they were not tested with a real screen reader.
- Uninstalling keeps settings, macros and workflows by design. Deleting `%APPDATA%\dev.uda.desktop` by hand is the only removal path.
- Macro **recording** is only implemented on Windows in this phase. The editor, storage and playback are platform-neutral, but recording elsewhere is not available and is not claimed.
- Windows input hooks can be blocked by other software. If the hook cannot be installed, recording fails with a clear message and nothing is captured.
- A macro records one canonical key per event. Left and right variants of a modifier collapse to the same name, keys outside the supported list are not recorded, and characters produced by a different keyboard layout are replayed as the named key, not the character.
- Macro playback timing is best-effort like every other automation: waits wake every 5 ms, and an OS input call already in flight cannot be interrupted.
- **Export** hands the file to the webview's download handling, so it lands in the system download folder. The app does not prompt for a location, and it never overwrites a saved macro: exports are copies.
- Simulation is a dry run, not an emulator of other applications. Delays advance a simulated clock, so a long wait takes almost no wall time; keyboard, mouse and Run Macro nodes report started/completed without calling the OS or the playback engine. It therefore proves graph logic, not real timing or external reactions.
- The production execution limit is one hour. The exact boundary, cancellation and nested-loop timeout are tested with the simulated clock; a real one-hour run was not performed.
- The trace keeps the last 50 events; a long loop does not grow the UI without bound. Undo history is capped at 100 editor snapshots.
- Workflows are deterministic data: there are no triggers, scripts, expressions, sub-workflows or image recognition. Conditions compare typed values, and loops are bounded by a fixed count or a while condition.
- Variables live for one run, start from their declared initial values, and are not persisted between runs or shared across workflows.
- A Loop has exactly one Body entry, one Body back-edge and one Exit. Every path in the body must return to the Loop; a branch that leaves the body is rejected. Nested loops are limited to 8 levels.
- A workflow owns the input lease for its whole run. Recording cannot start in parallel; there is no queueing.
- Workflow click coordinates are physical and fixed. With target lock off there is no foreground-window guard, so a moved window means the click lands somewhere else; with it on, a covered or out-of-bounds point stops the run.
- Workflow pause is a node-boundary pause (and event-boundary inside a macro). A Key Press hold finishes before the pause, deliberately, so pausing cannot leave a key down.
- The Workflow Builder adds `@xyflow/react` (React Flow) for the canvas. It is loaded with the page; no other editor dependency was added.
- Pages under automation keep polling while visible, and switching pages resets their scroll position; that is deliberate, so a page never opens half-scrolled.
- Wayland (Linux) is not supported for input; see PLATFORM_SUPPORT.md.
- This tool does not avoid detection and does not protect against bans. Automating input in games or online services may violate their rules.

## License

MIT. Third-party licenses are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## Phase 4A.1 coordinate precision

Window-relative mouse presses now re-resolve the stored client point immediately before the button
goes down, reposition if the target moved, verify the actual cursor, and only then dispatch. This
closes the Phase 4A case where a target shift between a macro's move and press produced a stale
physical click. The target lock and foreground/ownership checks remain mandatory. Acceptance is
recorded honestly in `.uda-test/README.md`; mixed-DPI/multi-monitor, recording, hotkey, disappearance,
occlusion, emergency-stop, restart and soak cases remain **not run** on this host.
