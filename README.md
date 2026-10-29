# Universal Desktop Automation

A free, open-source, lightweight desktop automation utility for Windows, macOS and Linux. Built with Tauri 2 (Rust backend) and React + TypeScript. No Electron, no account, no telemetry, no cloud, no AI features.

## Status: Phase 3A.1

| Area                    | State                                                                                                                  | Verified on Windows |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Dashboard               | Working: real status for both tools, active indicator, emergency-stop control, no fabricated history                   | Desktop-tested      |
| Auto Clicker            | Working: left/right/middle, interval, fixed count or continuous, start delay, current or fixed position, live counters | Desktop-tested      |
| Key Presser             | Working: single keys and modifier combinations, interval, hold, start delay, fixed count or continuous, live counters  | Desktop-tested      |
| Global hotkeys          | Start, Stop and Toggle for each tool, selected macro/workflow, recording and emergency stop; validated and persisted   | Desktop-tested      |
| Shared input lease      | Only one automation may send input at a time; a conflicting start is rejected with an explanation                      | Desktop-tested      |
| Settings                | `schemaVersion` 4 with migration from Phase 1, 2A and 3A; hotkeys, selections, tool defaults, reduced motion           | Desktop-tested      |
| Safety Center           | Informational                                                                                                          | Desktop-tested      |
| Macro Recorder          | Record real mouse and keyboard input, edit the timeline, save locally, replay with speed, repeats and pause/resume     | Desktop-tested      |
| Macro library           | Save, open, rename, duplicate, delete, export and import versioned macro JSON files                                    | Desktop-tested      |
| Windows installer       | NSIS per-user installer and standalone release executable, unsigned; install, upgrade, uninstall checked               | Desktop-tested      |
| Visual workflow builder | Drag-and-drop canvas, palette, inspector, validation, local library, import/export                                     | Desktop-tested      |
| Workflow execution      | Linear Start → … → End runs of clicks, key presses, delays and saved macros, with pause, stop and emergency stop       | Desktop-tested      |
| My Automations          | Placeholder: "Coming in a future phase"                                                                                | —                   |

Terminology used in this repository:

- **Unit-tested** — covered by `cargo test` or `npm test` with a fake input device.
- **Desktop-tested** — exercised against the real desktop application with real OS input, on Windows 11.
- **Unverified** — implemented but not exercised on hardware.

See [ROADMAP.md](ROADMAP.md) for what comes next, [ARCHITECTURE.md](ARCHITECTURE.md) for the code layout, [PLATFORM_SUPPORT.md](PLATFORM_SUPPORT.md) for per-OS behaviour, and [SECURITY.md](SECURITY.md) for what the app does and does not touch.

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

1. Open **Workflows** and press **New**. You get a Start and an End; drag from Start’s right-hand dot to the first node, and from the last node into End.
2. Add nodes with the palette above the canvas: **Mouse Click**, **Key Press**, **Delay**, **Run Macro**. Select a node to edit it in the inspector.
3. Set fixed physical coordinates for clicks, or a key/combination with a hold and repeat count. A Run Macro node uses a macro from your saved library.
4. Press **Save** at any point: an unfinished workflow is kept as a draft. **Run** only starts when the whole path is valid.
5. While a run is active the current node is highlighted and the panel shows progress. **Pause** takes effect at the next node boundary (or between a macro node’s own events); **Stop** and the emergency-stop shortcut release every key and button the run pressed.

A running workflow owns input for its whole duration, so the Auto Clicker, Key Presser, Macro Recorder and macro playback are refused until it stops. Fixed coordinates hit whatever is at that screen point if a window moves.

## Using global shortcuts

Open **Settings → Global hotkeys**. Each tool has its own **Start**, **Stop** and **Toggle** binding, recorded by pressing the combination rather than typing it.

- **Start** only starts an idle tool. Pressing it again while a run is active does nothing.
- **Stop** only stops a running tool and never starts one.
- **Toggle** starts when idle and stops when running.

For macro playback and workflows, choose a saved item in the same section. The shortcut starts exactly that saved macro or workflow, even when this window is in the background. If the item was deleted, the shortcut reports an error in Settings and starts nothing; it never falls back to whatever was opened last.

Optional Start and Stop actions ship unassigned, because adding more `Ctrl+Alt+Fn` defaults would collide with common Windows shortcuts. The established toggles and the emergency stop keep their defaults. Leave a binding empty to disable it, or use **Clear**. A rejected change leaves the previous working set registered, including the emergency stop.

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

| Limit                     | Value                                                     |
| ------------------------- | --------------------------------------------------------- |
| Nodes per workflow        | 200                                                       |
| Connections               | 400                                                       |
| Delay node                | 10 minutes each, 1 hour in total per run                  |
| Clicks per Mouse Click    | 1–1000, interval 0–60 000 ms                              |
| Key repeats per Key Press | 1–1000, hold 0–3000 ms, interval 0–60 000 ms              |
| Run Macro node            | repeats 1–1000, speed 0.1×–8×                             |
| Workflow file size        | 512 KiB                                                   |
| Path shape                | One Start, one End, one linear path, no branches or loops |

## Recording privacy

- Recording only runs during a session you start, and stops when the app closes.
- Events are held in memory until you save them; there is no automatic save and no autostart recording.
- Recordings never leave the machine, and the app has no network client.
- The app cannot reliably detect password fields in arbitrary Windows applications. Turn keyboard recording off for sensitive work; mouse-only recording is supported for exactly that reason.

## Hotkeys

| Action                | Default                |
| --------------------- | ---------------------- |
| Emergency stop        | `Ctrl+Alt+Shift+Pause` |
| Toggle Auto Clicker   | `Ctrl+Alt+F1`          |
| Toggle Key Presser    | `Ctrl+Alt+F2`          |
| Start/stop recording  | `Ctrl+Alt+F3`          |
| Toggle macro playback | `Ctrl+Alt+F4`          |     | Start and Stop for every tool, plus the workflow Toggle | Not assigned |

All bindings are editable in Settings and are captured as a combination containing at least one modifier. They are validated before registration (grammar, duplicates, OS rejection), and a rejected change leaves the previous working set in place, so the emergency stop is never silently lost. Shortcut starts use the saved tool configuration; a selected macro or workflow is started with one repeat, normal speed and no start delay.

## Counter semantics

**Successful** counts actions whose full down/up sequence the OS input API accepted. It does **not** confirm that the target application acted on them; verifying delivery per action would need an acknowledgement the app does not have. **Failed** counts actions whose input call returned an error. A press interrupted by Stop during its hold is not counted.

Counters are read from the backend, which reports them once a run leaves `Running`, so the panel shows the live state during a run and the final counts when it stops. A single action already in flight when Stop arrives can still reach the target after counting stops: measured once each in the continuous-click test and the 106-cycle soak, the target logged one more click than the counter reported. Treat the counter as "events the OS accepted", not as an exact delivery receipt.

## Coordinate semantics (fixed position)

Fixed coordinates and the current cursor position are **physical screen pixels**, because the app is DPI-aware. On a display scaled above 100% (for example 125%), DPI-unaware tools report smaller numbers for the same point: at 125%, physical `(400,400)` is reported as `(320,320)` by those tools. Use physical coordinates when typing values.

## Release build checks (Windows 11, 1920×1080 at 125%)

Measured on the installed release build, not the development build:

| Check                                       | Result                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| Cold launch to a window                     | 371 ms                                                                              |
| Launch to a usable webview                  | ~1.5 s (devtools endpoint answered at 1.55 s)                                       |
| Idle memory                                 | 5.5 MB app + ~150 MB over six WebView2 processes (357 MB working set)               |
| Idle CPU                                    | 0.03% of one core                                                                   |
| Release executable / installer              | 9.7 MB / 2.1 MB                                                                     |
| All three automation tools, hotkeys, macros | Ran against controlled test windows; see [.uda-test/README.md](.uda-test/README.md) |
| Close during playback with keys held        | Keys released in reverse order, process gone in 120 ms, nothing stuck               |
| Close during recording                      | Process gone in 123 ms, hooks removed, nothing written                              |
| Auto Clicker soak                           | 120 Start/Stop cycles, no clicks after the last stop, thread count stable           |

Limits of that evidence: one machine, one display scale, no code signing, and macOS/Linux were not built or run. Timing figures are measurements from single runs, not benchmarks.

## Limitations

- The installer is unsigned and there is no auto-update; a new version has to be installed by hand over the old one.
- The first action after the app starts can be late: Windows pays a one-time initialisation cost for the process's first injected input. Measured once as a 248 ms hold where 50 ms was configured; every later action in the same session matched its configured hold within 1 ms.
- Tool pages poll the backend every 150 ms while a run is active and once a second while idle, so a run started by a global hotkey appears in the UI within about a second. An idle app is therefore not fully timer-free.
- Global shortcuts control the automation, not the target window. They do not lock input to the window you intended, so a fixed-coordinate run still clicks whatever is at that screen point. A dedicated target-window lock remains a future safety milestone.
- Start/Stop/Toggle share the one input lease with the buttons and the emergency stop; a shortcut cannot start a second tool while another owns input, and the refusal names the current owner.
- Optional Start/Stop bindings are unassigned by default to avoid inventing conflicting Windows shortcuts. A combination already owned by another program is refused when saved, and the previous emergency stop stays registered.
- The selected macro or workflow id is stored, not its name. Deleting the saved item makes the shortcut report that it is no longer available instead of running something else.
- Input is sent to the focused window only. Background-window input is not implemented.
- Holding a key and pressing Stop releases it promptly, but an OS input call already in flight cannot be interrupted; there is no hard real-time guarantee on Windows.
- A forced kill (Task Manager "End task", `taskkill /F`) or a crash cannot release keys the app still holds. Use Stop, the emergency-stop hotkey, or close the window normally.
- Macro **recording** is only implemented on Windows in this phase. The editor, storage and playback are platform-neutral, but recording elsewhere is not available and is not claimed.
- Windows input hooks can be blocked by other software. If the hook cannot be installed, recording fails with a clear message and nothing is captured.
- A macro records one canonical key per event. Left and right variants of a modifier collapse to the same name, keys outside the supported list are not recorded, and characters produced by a different keyboard layout are replayed as the named key, not the character.
- Macro playback timing is best-effort like every other automation: waits wake every 5 ms, and an OS input call already in flight cannot be interrupted.
- **Export** hands the file to the webview's download handling, so it lands in the system download folder. The app does not prompt for a location, and it never overwrites a saved macro: exports are copies.
- Workflows execute **linearly** in this phase: no conditions, variables, loops, triggers or branching. Branches and loops are rejected with an explanation rather than guessed at.
- A workflow owns the input lease for its whole run. Recording cannot start in parallel; there is no queueing.
- Workflow click coordinates are physical and fixed. There is no foreground-window guard yet, so a moved window means the click lands somewhere else.
- Workflow pause is a node-boundary pause (and event-boundary inside a macro). A Key Press hold finishes before the pause, deliberately, so pausing cannot leave a key down.
- The Workflow Builder adds `@xyflow/react` (React Flow) for the canvas. It is loaded with the page; no other editor dependency was added.
- Pages under automation keep polling while visible, and switching pages resets their scroll position; that is deliberate, so a page never opens half-scrolled.
- Wayland (Linux) is not supported for input; see PLATFORM_SUPPORT.md.
- This tool does not avoid detection and does not protect against bans. Automating input in games or online services may violate their rules.

## License

MIT. Third-party licenses are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
