# Desktop acceptance harness

Local, controlled tests for the real desktop app. Everything here sends input only to its own
test windows, positioned by the scripts themselves. Never point it at another application.

> **Phase 4A.5-F: PowerShell native dispatch is retired.** `NativeInputAdapter.ps1`,
> `Invoke-GatedInput.ps1`, the Node adapter and their tests were removed. `SendClick.ps1`,
> `SendCombo.ps1`, `SendShortcut.ps1`, `HoldShortcut.ps1`, `BarrierCancel.ps1`,
> `EmergencyAfterHold.ps1`, `Activate.ps1`, `PositiveClick.ps1`, `EmergencyBurst.ps1` and
> `HeldKeyTest.ps1` remain terminal retirement shims. The only native acceptance helper is the
> fixed key-up `ReleaseKeys.ps1`, which is never run by a test. The tables and historical run
> notes below are retained as evidence but are superseded. See **Phase 4A.5-F** at the end,
> `.uda-test/INCIDENT.md` and `.uda-test/LIVE_ACCEPTANCE.md`.

## Why the app is driven over the devtools protocol

Windows exposes a webview's accessibility tree to UI Automation, but WebView2 disables that tree
once the last UIA client disconnects and does not rebuild it without restarting the app. A long
acceptance run therefore loses every control it was addressing (measured: 62 elements, then 4,
permanently). The harness instead launches the app with a devtools port:

```bash
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" npx tauri dev
```

`cdp.mjs` then drives the running webview and addresses controls by their `data-testid`
attributes. This is a test-only launch flag; a normal launch never opens a debugging port. It is
also the proof that the test identifiers are usable from an automated desktop client.

The same harness must run with **DPI-aware** helper processes (`Dpi.ps1`), because the app is
DPI-aware and its coordinates are physical pixels while PowerShell defaults to virtualised
coordinates. Mixing the two spaces makes clicks land tens of pixels away from where the app
intended them.

## Files

| File                     | Purpose                                                                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dpi.ps1`                | Opts the calling script into physical screen coordinates (shared helper).                                                                                                                            |
| `Diag.ps1`               | Prints the foreground window and window rects, for focus diagnosis.                                                                                                                                  |
| `Activate.ps1`           | **Retired in 4A.4.** No activation, click or ALT fallback; exits 25. Use `ForegroundStatus.ps1` read-only.                                                                                           |
| `KeyTarget.ps1`          | WinForms window that logs key-down/key-up with modifiers and timestamps, mouse clicks with client points, and focus activation/deactivation.                                                         |
| `ClickTarget.ps1`        | WinForms window that logs every mouse click with the button and client point.                                                                                                                        |
| `KeyState.ps1`           | Reports whether keys are currently held down at the OS level.                                                                                                                                        |
| `ReleaseKeys.ps1`        | Releases leftover modifiers after an intentional hard kill. Import-safe: dot-sourcing sends nothing.                                                                                                 |
| `SendClick.ps1`          | **Retired in 4A.4.** No native code; exits 25. No supported PowerShell input path.                                                                                                                   |
| `SendCombo.ps1`          | **Retired in 4A.4.** No native code; exits 25.                                                                                                                                                       |
| `cdp.mjs`                | Fixed devtools diagnostics: `ready`, `nav`, `text`, `state`, `wf`, `shot`, `getLabel`, `wait`, `op`. Screenshot output is confined to `evidence/`; generic `eval` and mutation commands are removed. |
| `App.ps1`                | Read-only UI Automation (`dump`, `ids`, `state`, `get`, `id`) plus fixed page navigation. `click`, `set` and event invocation paths are removed.                                                     |
| `SendShortcut.ps1`       | **Retired in 4A.4.** No native code; exits 25.                                                                                                                                                       |
| `SnapWindow.ps1`         | Saves a PNG of the app window (screen capture; can be covered by another window).                                                                                                                    |
| `ResizeApp.ps1`          | Resizes the app window to a logical client size, for laptop and minimum-size checks.                                                                                                                 |
| `Preflight.ps1`          | Historical Phase 3A preflight. It still raises the verified target; excluded from supported live acceptance. Do not run it.                                                                          |
| `RaiseTarget.ps1`        | Historical focus preparation. Window management only, but excluded from supported live acceptance because it changes foreground state.                                                               |
| `RestoreTarget.ps1`      | Historical geometry preparation (no activation); excluded from supported live acceptance.                                                                                                            |
| `HeldKeyTest.ps1`        | **Retired in 4A.4.** No CDP start and no input; exits 25.                                                                                                                                            |
| `SafetyCancelTest.ps1`   | **Retired in 4A.5.** Historical workflow-input cancellation test; exits 25.                                                                                                                          |
| `SoakTest.ps1`           | **Retired in 4A.5.** Historical workflow soak/recorder probe; exits 25.                                                                                                                              |
| `CloseApp.ps1`           | Posts `WM_CLOSE` and waits (bounded) for a normal exit.                                                                                                                                              |
| `HoldShortcut.ps1`       | **Retired in 4A.4.** No native code; exits 25.                                                                                                                                                       |
| `BarrierCancel.ps1`      | **Retired in 4A.4.** No native code; exits 25.                                                                                                                                                       |
| `FocusAfterHold.ps1`     | Historical focus-change helper for the second target; excluded from supported live acceptance. Do not run it.                                                                                        |
| `EmergencyAfterHold.ps1` | **Retired in 4A.4.** No native code; exits 25.                                                                                                                                                       |
| `ForeignOverlay.ps1`     | A non-activating topmost test window used to cover a click point, for occlusion tests.                                                                                                               |
| `Watch.ps1`              | Read-only sampling of foreground and point ownership during a run; reports every violation.                                                                                                          |
| `CloseTarget.ps1`        | Posts `WM_CLOSE` to the approved test target and waits (bounded) for it to exit.                                                                                                                     |

Run the driver as `node cdp.mjs <command> ...` from this directory. Wrap calls with `timeout`
so a wedged webview can never hang a test run.

## Procedure

1. Start the app with the devtools port (see above) and wait for `node cdp.mjs ready`.
2. Start the test window you need at physical `(380,350)`; put test points inside it.
3. For keyboard cases, activate the test window and confirm `ACTIVATED=TRUE` before starting a run.
4. Drive the app with `cdp.mjs`, then compare the target's log with the configured values.
5. Check `KeyState.ps1` after every stop or emergency stop: nothing may be left down.

## What could send input through Phase 4A.3 (historical)

These scripts inject real input, so each one is bounded to a destination it can prove:

| Script                                                            | Sends                                                                     | Bound                                                                                                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SendClick.ps1`                                                   | a click at given coordinates                                              | refuses unless the top-level window **under the point** is titled `UDA … Target (test)` (exit 6 otherwise). Verified: it refused a point over an unrelated application |
| `Activate.ps1`                                                    | a click only on the target's own centre, then an ALT tap as a last resort | the point is computed from the target's own rectangle, and the target is selected by explicit HWND or a unique title match                                             |
| `SendCombo.ps1`, `SendShortcut.ps1`                               | a modifier+key combination                                                | goes to whatever holds the foreground, so it is only used with a UDA test target focused; this is inherent to testing global hotkeys                                   |
| `HoldShortcut.ps1`, `BarrierCancel.ps1`, `EmergencyAfterHold.ps1` | a global shortcut and a stop chord while its modifiers are held           | independently verify that the approved target process and HWND still own the foreground immediately before sending; abort on any mismatch                              |
| `cdp.mjs`                                                         | nothing to the OS                                                         | drives the app's webview over the devtools protocol; every request and wait is deadline-bounded                                                                        |
| `KeyTarget.ps1`, `ClickTarget.ps1`                                | nothing                                                                   | only record what arrives; they never inject input                                                                                                                      |

The harness therefore cannot click an unrelated window by accident, and cannot type into one except
through the two combination senders, which the procedure keeps pointed at a test window. Never point
any of it at a game, a browser with live accounts, or anything containing sensitive data.

### Rules learned the hard way

- **Never run two test targets over each other.** Both are `TopMost`; an overlapping window
  silently swallows the input and the log stays empty while the app still reports success. Keep
  windows disjoint (the click target needs the area around `400,400` and `500,450`, so run the key
  target at `1050,720`).
- **The ignored Rust OS tests live in physical pixels.** Their test binary calls
  `SetProcessDPIAware`, because a DPI-unaware process makes `SendInput` interpret absolute
  coordinates in virtualised space: on this 125% display a `(400,400)` click landed at physical
  `(500,500)` before that call. The app is DPI-aware, so its typed coordinates are physical.
- **Verify the target actually logged the input.** An app-side counter means the OS accepted the
  event, not that any window received it.

## Observed results, earlier run (Windows 11, 1920x1080 at 125%)

The checks below were observed before the re-run in the next section, which repeats most of them.
The rows here are the ones it did not repeat.

| Check                                                                 | Observation                                                                                              |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Start delay 2000 ms                                                   | First key-down 2170 ms after the Start click                                                             |
| Emergency stop during a 3000 ms hold, other window focused            | Held keys released at 1.93 s (Stop), reverse order, OS key state clear                                   |
| Close app during a hold                                               | _Defect found:_ Ctrl/Shift/K stayed down. Fixed in that change set; re-tested: released in reverse order |
| Settings restart                                                      | AC interval 321 and KP `Shift+J`/456 ms survived a full app restart                                      |
| 100+ Auto Clicker start/stop cycles                                   | 106 real cycles; thread count 8 before and after; no clicks after the last stop                          |
| Real-OS click suite (`cargo test --test os_input_smoke -- --ignored`) | 5/5 pass: left, right, middle, current-cursor, delay, continuous stop (9.6 ms latency)                   |

## Re-run after the focus fix (same machine)

Note: the click-target window must not overlap the key target, or the input is swallowed. During
this run the key target was moved to `1050,720`.

Keyboard acceptance was previously blocked: the WinForms target could not reliably become
foreground. `Activate.ps1` now verifies `GetForegroundWindow` after each attempt, falls back to a
click on the target's own centre and then to an ALT tap plus `AttachThreadInput`, and reports
`ACTIVATED=TRUE/FALSE`. All keyboard cases below ran with `ACTIVATED=TRUE` and the target holding
the foreground for the whole run.

| Check                                                                      | Observation                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Single key `E`, 3 presses, 300 ms interval, 50 ms hold                     | 3 DOWN/UP pairs, no modifiers; holds 50/51/51 ms; periods 352/352/353/351 ms                                                                                                                                                   |
| First action of a session                                                  | First hold of the very first run measured 248 ms against a configured 50 ms; every later action was within 1 ms                                                                                                                |
| Modifiers `Ctrl+Shift+H`, 200 ms hold, count 2                             | Ctrl, Shift, H down 4 ms apart; H, Shift, Ctrl up in reverse; holds 194/195 ms; period 604 ms = hold 200 + interval 400                                                                                                        |
| Continuous `K`, 3000 ms hold, Stop during the hold                         | State Running (Start disabled, Stop enabled); stop clicked at 17:46:00.693, key-up recorded 17:46:00.829 (136 ms later); last event a key-up; 2 downs / 2 ups; OS key state clear                                              |
| Emergency stop hotkey during a 2500 ms `Ctrl+Shift+K` hold, target focused | K released 171 ms after its key-down and ~4 ms after the hotkey fired, reverse order (K, Shift, Ctrl); OS key state clear                                                                                                      |
| Dashboard emergency stop during a hotkey-started run                       | Indicator `Active` → `Ready`; presses stop; Key Presser reports Stopped with 9 completed presses; no keys left down                                                                                                            |
| 10 Key Presser start/stop cycles                                           | 10 downs / 10 ups; no keys held at the OS level; app thread count 10 before and after                                                                                                                                          |
| Graceful close (WM_CLOSE) during a 2500 ms `Ctrl+Shift+K` hold             | Mid-hold OS state was Ctrl+Shift+K all DOWN; after close the app exited cleanly and the log ends with K up, Shift up, Ctrl up                                                                                                  |
| Lease conflict: Auto Clicker running, then Key Presser                     | `the Auto Clicker is already sending input. Stop it before starting the Key Presser.`; clicker kept clicking (59 clicks)                                                                                                       |
| Lease conflict: Key Presser running, then Auto Clicker                     | `the Key Presser is already sending input. Stop it before starting the Auto Clicker.`; second start afterwards succeeded, so the lease is released                                                                             |
| Stop during continuous clicking                                            | 96 clicks at the stop, still 96 a second later — no orphaned clicks                                                                                                                                                            |
| Hotkey `Ctrl+Alt+F2` with the target focused                               | Key Presser ran 5 presses of the saved config; E downs 461/461/462/461 ms apart, holds 61 ms each                                                                                                                              |
| Hotkey `Ctrl+Alt+F1` with the target focused                               | Auto Clicker produced exactly 5 clicks at the saved fixed point; none after                                                                                                                                                    |
| _Defect found_: Dashboard/status hook                                      | A hotkey-started run delivered 5 real presses while the Dashboard still showed `Ready`. Fixed by adding an idle poll (see ARCHITECTURE.md); re-tested: `Active` during the run, emergency-stop button available, `Ready` after |
| Duplicate hotkey (`Ctrl+Alt+F1` twice)                                     | `Toggle Key Presser uses the same shortcut as Toggle Auto Clicker (Ctrl+Alt+F1).`; nothing persisted; F1 still clicked 5 times                                                                                                 |
| Reserved hotkey `Ctrl+Alt+Delete` for emergency stop                       | Rejected with the OS message (`HotKey already registered`); persisted value unchanged; the previous emergency stop still halted a running automation, and the toggles still worked                                             |
| Changed hotkey `Ctrl+Alt+F3`                                               | Saved cleanly, persisted, old `F2` started nothing (0 presses), new `F3` ran the saved config                                                                                                                                  |
| Restart persistence                                                        | After a full restart the UI restored `Ctrl+Shift+K` / hold 2500 / interval 200 / continuous and hotkeys `Ctrl+Alt+F3`, `Ctrl+Alt+Shift+Pause`; `F3` still toggled the tool                                                     |
| Real-OS click suite, target receipt                                        | 5/5 pass and the target logged them: current-cursor click at physical `(500,450)`, 3 left + 2 right + 2 middle at `(400,400)`, delayed click 916 ms after start, 5 continuous clicks with 3.9 ms stop latency                  |
| 106-cycle Auto Clicker soak                                                | 106 starts / 106 stops through the real UI; 210 clicks delivered to the target; none after the final stop; threads 11 → 8                                                                                                      |

## Phase 2B: recording and playback (same machine)

The recorder ignores synthetic input by design, and this machine has no physical input device the
harness can steer, so capture was exercised with the documented test-only launch flag:

```bash
UDA_TEST_RECORD_INJECTED=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" npx tauri dev
```

A normal launch ignores injected input, which is what stops playback from recording itself; the flag
only relaxes that check in the recorder and is never set by the app. Recording used real clicks sent
by `SendClick.ps1` to `UDA Click Target (test)` and real chords sent to `UDA Key Target (test)`, both
confirmed by the targets' logs rather than by app counters.

| Check                                            | Observation                                                                                                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record three real clicks                         | Six events (three down/up pairs) with the button of each, saved as `Click trio`; target log matched the click count                                                    |
| Record mouse movement with clicks                | Moves stored as physical coordinates; `Click moves` replayed both clicks at the recorded points                                                                        |
| Playback at 2×                                   | The 708 ms gap between two recorded clicks arrived 716 ms apart — speed scaling on real input                                                                          |
| Record `Ctrl+Shift+H`, mouse held still          | Six events in exact order (Ctrl down, Shift down, H down, H up, Shift up, Ctrl up); the recording stop shortcut itself was excluded from the macro                     |
| Playback of that chord at 2×                     | Same order, intervals halved; the 3 s gap before the release arrived as 1.5 s                                                                                          |
| Recorded macros survive a restart                | All three macros were listed after a full app restart and replayed from disk                                                                                           |
| Repeat count 2, one click macro                  | Exactly four clicks logged by the target, no more after completion                                                                                                     |
| Pause then resume                                | Target logged nothing during the pause; the remaining events arrived after Resume                                                                                      |
| Normal Stop during playback                      | Playback reported Stopped, no further events, OS key state clear                                                                                                       |
| Emergency stop during a 3000 ms held `H`         | H released 39 ms after the hotkey arrived, reverse order, OS key state clear                                                                                           |
| Ten repeated playbacks of the chord              | Ten clicks over five runs, no keys left down                                                                                                                           |
| Record / stop / record again, three times        | Hooks installed and removed each time; no duplicate registration and no events left over between sessions                                                              |
| Lease conflict while a macro plays               | Second start rejected with `macro playback is already playing back a macro. Stop it before starting the Key Presser.`; the running macro finished normally             |
| Lease conflict in the other direction            | The Auto Clicker was refused with `… Stop it before starting the Auto Clicker.` while playback held the lease, and started after it stopped                            |
| Malformed import                                 | Rejected with a validation message; the existing library was unchanged                                                                                                 |
| Hotkey playback with another window focused      | The chord reached the target while the app was in the background                                                                                                       |
| Graceful close during a 10 s held `Ctrl+Shift+H` | Keys were down at close; H, Shift and Ctrl were released 41 ms after `WM_CLOSE` in reverse order, process gone 50 ms after the request; idle-app close took 145–148 ms |
| Settings after the 2B upgrade                    | File still held the Phase 2A shape; the app loaded it, filled the new recording/playback hotkeys with defaults and rewrote `schemaVersion` 3 on the next save          |

Two observations worth keeping in mind when reading a run:

- The **first event's `delayMs` is the gap between the click on Record and the user's first action**.
  A macro recorded after a pause therefore starts with that pause; it is data, not a start delay.
  Set the field to `0` when a test needs the first event immediately.
- The key target's log records whatever is typed **while it has focus**. Unrelated keystrokes from
  the machine show up in it, so compare only the lines bracketed by the expected run.

## Release build (Phase 2C)

Everything above ran against `tauri dev`. The same harness drives the installed release build, because
the devtools port is an environment variable rather than a build feature:

```bash
# install once, then launch the installed exe
"$LOCALAPPDATA/Universal Desktop Automation/universal-desktop-automation.exe"
# with, for the harness only:
UDA_TEST_RECORD_INJECTED=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
```

`node cdp.mjs ready` then sees the release webview exactly as it sees the dev one, which also proves the
production build serves its embedded frontend (`location.href` is `http://tauri.localhost/`, not
`localhost:1420`).

Two harness additions came out of this run:

- `node cdp.mjs shot <path>` captures the app's own webview with `Page.captureScreenshot`. Use it for
  visual review: a screen grab of the window races with whatever else is on the desktop, and during this
  run one capture came back as a completely different application.
- `ResizeApp.ps1 -Width <logical> -Height <logical>` resizes the window for viewport checks. The app
  enforces its 900×600 minimum.

| Check (installed release build)                     | Observation                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Release launch                                      | No console window, no dev server; `http://tauri.localhost/`; 1120×740 logical / 1400×925 physical at 125%                                                                                        |
| Auto Clicker: left, right, middle at 400,400        | 3 left, 2 right, 2 middle clicks logged by the target, all at client point 141,112                                                                                                               |
| Auto Clicker: current cursor at 500,450             | 3 clicks at client 241,162 (physical 499,444)                                                                                                                                                    |
| Auto Clicker: count, interval, Start, Stop          | Count exact; intervals 210–216 ms for a configured 200 ms; Stop froze the log                                                                                                                    |
| Auto Clicker: emergency stop while continuous       | State Stopped; no clicks after the stop settled; no keys held                                                                                                                                    |
| Key Presser: `E`, 3 presses, hold 50, interval 300  | 3 DOWN/UP pairs, holds 60/50/51 ms, periods 331/351 ms                                                                                                                                           |
| Key Presser: `Ctrl+Shift+H`, hold 200, count 2      | Ctrl, Shift, H down 2–3 ms apart; H, Shift, Ctrl up in reverse; holds 195–200 ms; period 603 ms                                                                                                  |
| Key Presser: continuous `K`, Stop during a hold     | Stopped mid-hold (UP 1.75 s into a 3 s hold), OS key state clear                                                                                                                                 |
| Key Presser: emergency stop during `Ctrl+Shift+K`   | K released at 1.50 s of a 2.50 s hold, reverse order, immediately after the hotkey; no stuck keys                                                                                                |
| Lease: clicker running, then Key Presser            | Refused: `the Auto Clicker is already sending input…`; clicker kept clicking (8 → 20)                                                                                                            |
| Lease: Key Presser running, then Auto Clicker       | Refused: `the Key Presser is already sending input…`; clicker started after the release (2 clicks)                                                                                               |
| Hotkey `Ctrl+Alt+F1` (clicker) with target focused  | Started with the saved config, Dashboard showed `● Active` and the stop button, second press stopped it                                                                                          |
| Hotkey `Ctrl+Alt+F2` (key presser)                  | 3 `E` presses at the saved settings; the first overlapped the hotkey's own modifier release (target saw `Ctrl+Alt+E`)                                                                            |
| Duplicate hotkey                                    | `Toggle Key Presser uses the same shortcut as Toggle Auto Clicker (Ctrl+Alt+F1).`; nothing persisted                                                                                             |
| Reserved `Ctrl+Alt+Delete` for emergency stop       | `Emergency stop could not be registered (HotKey already registered …)`; persisted value unchanged; old shortcut still stopped a running clicker                                                  |
| Change emergency stop to `Ctrl+Alt+F5`              | Saved; old `Ctrl+Alt+Shift+Pause` no longer stopped a run, F5 did                                                                                                                                |
| Macro recording of real clicks                      | 9 events (3 moves + 3 down/up pairs), saved as `Release clicks`; first delay is the gap from Record to the first click                                                                           |
| Timeline editing                                    | Delay edited to 0 (row shows 00:00.000, validation stays valid); reorder moved the event; delete of a mouse-up produced `The macro ends with left still pressed…`; Repair removed 1 orphan press |
| Library: save, rename, duplicate, delete            | All four applied; delete asked `Delete "…" permanently?` (dialog auto-accepted by the driver)                                                                                                    |
| Export / import                                     | Export wrote `Release clicks renamed.json` (793 B) to the download folder; importing it created a new id; malformed JSON rejected and nothing written                                            |
| Playback: pause/resume at 0.5×                      | Paused at 1 click, no input for 1.5 s, resumed and finished with 3 clicks                                                                                                                        |
| Playback: repeat 2 at 4×                            | Exactly 6 clicks                                                                                                                                                                                 |
| Playback vs Key Presser                             | Refused: `macro playback is already playing back a macro…`                                                                                                                                       |
| Recording vs Auto Clicker                           | Refused: `the Macro Recorder is already recording input…`                                                                                                                                        |
| Recording stop shortcut `Ctrl+Alt+F3`               | Stopped the session; the shortcut's own keys were not recorded (6 events, all mouse)                                                                                                             |
| Emergency stop while recording                      | Left `Failed`/0 events with "Nothing was captured" (nothing had been recorded yet); hooks removed                                                                                                |
| Close during a held `Ctrl+Shift+H` (imported macro) | Keys were DOWN at `WM_CLOSE`; released H, Shift, Ctrl in reverse; process gone in 120 ms; OS key state clear                                                                                     |
| Close while recording                               | Process gone in 123 ms, no leftover process or WebView2 child, nothing written to the macro folder                                                                                               |
| Restart persistence                                 | 6 macros and the saved clicker config (continuous, 150 ms, fixed 400,400) restored                                                                                                               |
| 120-cycle Auto Clicker soak                         | 120 starts / 120 stops in continuous mode, 120 clicks, none after the final stop, threads 23 → 17                                                                                                |
| Visual review at 1120×740, 1280×720, 900×600        | No clipping or horizontal overflow; one defect found: pages opened at the previous page's scroll offset (fixed in `App.tsx`)                                                                     |

One caveat about this run: another automation tool was active on the same desktop and injected stray
keystrokes once (a `Ctrl+Shift+H` sequence appeared in the key log about a second after the app had
exited). Compare only the lines bracketed by an expected run, and prefer fixed coordinates over
current-cursor mode when other software may move the pointer.

## Phase 3A: workflow builder acceptance (Windows 11, 1920x1080 at 125%)

All runs below used the rebuilt release executable
`src-tauri/target/release/universal-desktop-automation.exe` (`npx tauri build --no-bundle`) and the
single WinForms target `UDA Key Target (test)`, which logs mouse and keyboard events in one ordered
log. Target identity and geometry, DPI-aware physical: HWND 460412, pid 14916, rect
`L300 T250 R720 B510`; with its non-client border the client origin is screen `(309,288)`, so a
physical `(400,400)` click arrives at client `(91,112)` and `(470,400)` at `(161,112)`.

Before every input-injecting case, `Preflight.ps1` checked the live process and command line, the
HWND title and owning pid, that both click points lie inside the target rectangle, that the target
owns the point after being raised, that it holds the foreground, and that geometry did not change
while raising. It now declares `[CmdletBinding()]`, so a typo such as `-X` instead of `-ClickX` is a
hard error rather than silently checking a different point. The desktop moved the target once
(`L255 T472`); the preflight refused and no input was sent. `RestoreTarget.ps1` put it back to the
approved rectangle before the next case.

| Check                                              | Target-side observation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start → Click 470,400 → Delay 3000 → Key E → End   | Click and `E` DOWN/UP reached the target in workflow order; 3015 ms observed against 3000 ms configured; three repeat runs identical; final key/button state clear                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Stop during the Delay of the same workflow         | State stopped; the `E` step never ran; target log gained no key events; no stuck input                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Start → Run Macro (`WF mixed input`) → Delay → End | Macro events arrived in order (move to 470,400, left down/up, `Q` down/up); the runner stayed on the Run Macro node until the macro finished, then advanced to Delay; lease held throughout; no deadlock; run completed 5502 ms after start                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Missing macro, UI pre-check                        | `Node "Run macro": the macro it refers to is no longer saved. Choose another macro.`; nothing started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Missing macro, backend path                        | `Node "Run macro": the macro could not be loaded: Could not open the macro file: The system cannot find the file specified. (os error 2) Delete this node or choose another macro.`; zero input; state unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Recorder holds the lease → workflow Run            | `the Macro Recorder is already recording input. Stop it before starting the Workflow Runner.`; after stopping the recorder, the workflow started immediately                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Workflow running → Key Presser                     | `the Workflow Runner is already running a workflow. Stop it before starting the Key Presser.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Workflow running → Auto Clicker                    | `the Workflow Runner is already running a workflow. Stop it before starting the Auto Clicker.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Workflow running → Macro Recorder                  | `the Workflow Runner is already running a workflow. Stop it before starting the Macro Recorder.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Workflow running → macro playback                  | `the Workflow Runner is already running a workflow. Stop it before starting macro playback.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Workflow still healthy during all four rejections  | Backend state stayed `running`; Stop then reached `stopped`; the recorder took the lease immediately afterwards                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Auto Clicker holds the lease → workflow Run        | `the Auto Clicker is already sending input. Stop it before starting the Workflow Runner.` The clicker used a 5 s interval so only one click was sent before it was stopped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Key Presser holds the lease → workflow Run         | `the Key Presser is already sending input. Stop it before starting the Workflow Runner.`; the Key Presser produced one `E` DOWN/UP pair (50 ms hold) and stopped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Emergency stop during a 3000 ms held `E`           | `E` DOWN 01:37:14.704; hotkey sent 01:37:14.815; `E` UP 01:37:14.837 — released **22 ms** after the shortcut; state `stopped`; lease probe accepted; OS `E`, `Q` and modifiers all up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Graceful close during a 3000 ms held `E`           | `E` DOWN 01:38:01.966; `WM_CLOSE` 01:38:02.071; `E` UP 01:38:02.121 — released **49 ms** after the close request; process exited; OS keys up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Stop during macro playback while `Q` is held       | `Q` DOWN 01:37:46.762; stop requested 01:37:47.668; `Q` UP 01:37:47.671 — released **3 ms** later; state `stopped`; OS `Q` up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Stop during a 15 s Delay                           | Stop request → state `stopped` in 2 ms (status poll); zero target log lines during the run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Invalid graphs (backend, and UI for the first)     | All rejected before input: missing Start `Add a Start node: the workflow needs one.`; two Starts `A workflow can have only one Start node (found 2).`; missing End `Add an End node: the workflow needs one.`; orphan `"Wait 500 ms" is not connected to the Start → End path.`; branch `"Left click at 400, 400" has 1 incoming and 2 outgoing connections. Only a single linear path is supported.`; cycle `(a→b→a)` `"Left click at 400, 400" has 2 incoming and 1 outgoing connections. Only a single linear path is supported.`; coordinates `keep coordinates within ±1000000.`; key `Unknown key "NotAKey".`; macro reference as above; malformed JSON `This is not a valid workflow file: EOF while parsing a value…`; wrong shape `invalid type: string "nope", expected a sequence…`. Status stayed unchanged, zero input, no active-node highlight. UI case: opening a saved workflow, deleting Start in the inspector and pressing Run showed the same message with no run |
| CRUD on disposable workflows                       | Duplicate → `Accept persistence copy`, rename → `Accept crud temp` (opened with 5 nodes / 4 edges), delete confirmed with `Delete "Accept crud temp" permanently?`; the original remained saved and unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### Persistence

A workflow `Accept persistence` (Start → Mouse Click 400,400 → Delay 500 → Key Press `E` 50 ms → End)
was created through the editor: New, palette buttons, and four real drag connections between handles,
then Save. Its normalized document (ids, types, positions, properties, edge ids) was byte-identical
after a normal window close and a relaunch of the release executable. Opened from the library after
the restart, it ran with target-side evidence: MOUSE Left at client 91,112 (physical 400,400) at
01:47:58.075, `E` DOWN 01:47:58.575 and UP 01:47:58.627 (500 ms after the click), run completed 3/3
nodes. Later runs of delete/rename used only the disposable copy; existing workflows and macros were
left in place.

### Visual editor audit

Window sizes below are the requested logical sizes; WebView2 reports the inner viewport.

| Size (window → viewport) | Canvas top | Palette top | First node top         | Horizontal overflow | Notes                                                                                                                             |
| ------------------------ | ---------- | ----------- | ---------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 1120×740 → 1106×703      | 418        | 363         | 660 (visible)          | none                | Canvas first, library below it                                                                                                    |
| 1280×720 → 1266×683      | 418        | 363         | 660 (visible)          | none                | Stacked layout; the 3-column layout moved to ≥1400 because at 1266 it squeezed the toolbar to 276 px and pushed the canvas to 605 |
| 900×600 → 886×563        | 491        | 413         | 733 (needs one scroll) | none                | Minimum window; the canvas header is visible but the graph itself needs a scroll                                                  |

_Defect found and fixed:_ at 1120×740 the saved-workflow list sat above the canvas. With 11 entries
the list was 1350 px tall, so the canvas began at y=1760 and the graph could not be seen without a
long scroll. The stacked layout now puts the palette and canvas first (library next, inspector last)
and the three-column layout needs a 1400 px viewport. A second defect found while testing: nodes
added through the palette could land outside the current view (fit was only applied on first mount);
the canvas now fits the view when the graph grows. Re-measured after the fix: canvas top 418 at both
1120×740 and 1280×720, first node visible at 660.

Interactions: node drag moved the Key Press node by (+65,+46); real handle drags created the four
connections; inspector edits changed `E` → `F` and back with the node title and dirty flag updating
live; pan changed the viewport translate; wheel zoom changed scale 0.539 → 0.752; Fit View restored a
centered 0.613; Run/Stop enablement, active-node label (`Delay`), progress (`Node 1 / 1 · 0 done`),
one highlighted node during the run and zero after Stop all behaved. Empty state showed
`wf-canvas-empty`, `wf-no-workflow`, the empty inspector and a disabled Run. All 75 buttons had an
accessible name, both inputs were labelled, focus showed a 1.6 px outline, and two live regions were
present. React Flow's canvas itself is not keyboard-focusable; that is a library default and remains
a limitation.

Screenshots: `screenshots/wf-1120x740.png`, `wf-1280x720.png`, `wf-900x600.png` (untracked).

### Repeated runs and resources

20 sequential runs of a Start → Delay 150 ms → End workflow after three warm-up runs: all completed,
3182 ms total, status JSON 171 bytes. App process before → after 2.5 s idle: threads 17 → 17, handles
343 → 343, private memory 5.36 → 5.37 MB, working set 28.34 → 28.36 MB. Zero target log lines (the
workflow contains no input nodes) and the recorder/lease probe was accepted afterwards, so no lease
or input hook survived. No memory improvement is claimed; these are the observed deltas.

A human typed into the topmost target window during one lease run (the log shows text no automation
sent). The preflight was re-run and passed afterwards, and only log intervals bracketed by an expected
run were used as evidence.

## Phase 3A.1: global Start/Stop/Toggle (Windows 11, 1920x1080 at 125%)

Run against the rebuilt release executable
`src-tauri/target/release/universal-desktop-automation.exe` (`npx tauri build --no-bundle`) and the
single WinForms target `UDA Key Target (test)`. Target identity: HWND 4851422, pid 19976. `Preflight.ps1`
was run before every input-injecting case and reported `PREFLIGHT OK` each time; it checks the live
process and command line, HWND title and owner, every click point inside the target, point ownership,
foreground and unchanged geometry.

The desktop moved the target during the run. Early cases ran at rect L380 T350 R800 B610, 420x260;
its client origin was screen `(389,388)`, so physical `(470,400)` arrived at client `(81,12)`. It was
later found at L421 T345; preflight refused that geometry, no input was sent, and `RestoreTarget.ps1`
moved it to L300 T250 R720 B510. That rect has client origin `(309,288)`, so the same physical point
arrived at client `(161,112)` for the later cases. Every preflight verified the current rect, point
ownership and foreground immediately before input, and refused on any mismatch.

Configured bindings for this run:

| Action                           | Binding                                             |
| -------------------------------- | --------------------------------------------------- |
| Emergency stop                   | `Ctrl+Alt+Shift+Pause`                              |
| Auto Clicker Start/Stop/Toggle   | `Ctrl+Alt+F5` / `Ctrl+Alt+F6` / `Ctrl+Alt+F1`       |
| Key Presser Start/Stop/Toggle    | `Ctrl+Alt+F7` / `Ctrl+Alt+Shift+F8` / `Ctrl+Alt+F2` |
| Macro Recording                  | `Ctrl+Alt+F3`                                       |
| Macro Playback Start/Stop/Toggle | `Ctrl+Alt+F9` / `Ctrl+Alt+F10` / `Ctrl+Alt+F4`      |
| Workflow Start/Stop/Toggle       | `Ctrl+Alt+J` / `Ctrl+Alt+K` / `Ctrl+Alt+L`          |

Two candidate defaults were refused by the OS on this machine: `Ctrl+Alt+F8` (`HotKey already
registered`, used by another program) and `Ctrl+Alt+F12`. The app rejected the changes, persisted
nothing, and showed `Only the emergency stop is registered` after the startup refusal. The run then
used `Ctrl+Alt+Shift+F8` and the letter bindings above, which registered cleanly.

Test fixtures (saved, disposable): `Hotkey held key` macro (`m-hotkey-held`: click 470,400, then `H`
down for 3000 ms) and `Hotkey click then delay` workflow (`w-hotkey-delay`: click 470,400, Delay
5000 ms, `E` 50 ms, End). Clicker: left, 200 ms, fixed 470,400. Key Presser: `E`, 50 ms hold, 300 ms
interval, 3 presses.

| Check                                              | Observation                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start Auto Clicker by global shortcut              | 6 real clicks at the target (`02:45:10.933`, `11.150`, `11.351`, `11.564`, `11.767`, `11.967`), exactly the configured 200 ms cadence; backend `finished`, 6 successful.                                                                                                                                                     |
| Stop Auto Clicker by global shortcut               | Continuous run stopped at 9 clicks; status `stopped`; still 9 clicks 1.5 s later; OS key state clear.                                                                                                                                                                                                                        |
| Toggle Auto Clicker                                | `Ctrl+Alt+F1` started a continuous run (8 clicks), second press stopped it; no clicks after, state `stopped`.                                                                                                                                                                                                                |
| Rapid repeated Start                               | Four `Ctrl+Alt+F5` presses inside ~300 ms produced one session: 11 clicks at a consistent 217 ms cadence, not the ~108 ms two sessions would give. Stop left 11 clicks.                                                                                                                                                      |
| Start/Stop Key Presser                             | `F7` delivered 3 `E` DOWN/UP pairs (50 ms holds); the first pair still carried the hotkey's `Ctrl+Alt` modifiers. A later stop press while idle changed nothing.                                                                                                                                                             |
| Toggle Key Presser                                 | Continuous `E` at 700 ms: second `F2` stopped it after 3 presses; none in the following 1.2 s; state `stopped`.                                                                                                                                                                                                              |
| Start selected macro                               | `F9` played exactly the selected macro: one left click at client 81,12 (physical 470,400) and `H` DOWN, then the 3 s hold.                                                                                                                                                                                                   |
| Stop macro during held key                         | `F10` during the hold: `H` UP at `02:47:34.495`, the stop chord's `F10` UP at `.541`; state `stopped`, final OS state all up. Release is immediate (single-digit ms once the chord arrives).                                                                                                                                 |
| Toggle macro                                       | `F4` started the same macro and a second `F4` stopped it during the hold; `H` UP arrived immediately after the chord; state `stopped`.                                                                                                                                                                                       |
| Start selected workflow                            | `Ctrl+Alt+J` produced one click at client 81,12 (physical 470,400) and advanced to the 5 s Delay (`progress 1/3`, node `d-1`).                                                                                                                                                                                               |
| Stop workflow during Delay                         | `Ctrl+Alt+K` during the delay: state `stopped`, progress stayed 1/3, no `E` and no further input.                                                                                                                                                                                                                            |
| Toggle workflow                                    | `Ctrl+Alt+L` started the workflow (one click), second `L` stopped it during the delay.                                                                                                                                                                                                                                       |
| Emergency stop during held macro key               | `H` DOWN `02:48:32.291`; emergency chord arrived `02:48:33.868`-`33.875`; `H` UP at `33.875`, before the `Pause` key-up at `.933`. State `stopped`; OS `H`, `E`, `K` and all modifiers up.                                                                                                                                   |
| Emergency stop during Auto Clicker                 | Continuous run stopped at 6 clicks, none in the next second; state `stopped`.                                                                                                                                                                                                                                                |
| Graceful close during a held key                   | `H` DOWN at `02:48:43.612`, window close requested during the hold, `H` UP at `45.283` with no modifiers; the process exited and the OS key state was clear.                                                                                                                                                                 |
| Lease: Auto Clicker running → Key Presser shortcut | Refused with `the Auto Clicker is already sending input. Stop it before starting the Key Presser.`; the clicker kept clicking (10 → 12) and the Key Presser stayed idle. After `F6`, `F7` immediately produced 3 `E` presses, proving the lease was released.                                                                |
| Lease: workflow running → macro playback           | Refused with `the Workflow Runner is already running a workflow. Stop it before starting macro playback.`; workflow stayed `running` until `K`.                                                                                                                                                                              |
| Lease: recorder → workflow                         | Refused with `the Macro Recorder is already recording input. Stop it before starting the Workflow Runner.`; the recorder stayed `recording` until `F3`.                                                                                                                                                                      |
| Missing selected macro at runtime                  | File moved away, `F9`: `The selected macro is no longer available (...). Choose another macro under Settings → Global hotkeys.`; target log contained only the hotkey's own five key events, no click and no `H`. File restored.                                                                                             |
| Missing selected workflow at runtime               | Same pattern for `Ctrl+Alt+J`: named error, status unchanged, zero mouse events.                                                                                                                                                                                                                                             |
| Invalid graph selected                             | `w-hotkey-invalid` (no Start) selected and `Ctrl+Alt+J`: `Add a Start node: the workflow needs one.`, zero mouse events, run never started.                                                                                                                                                                                  |
| Duplicate shortcut rejected                        | Setting Start workflow to `Ctrl+Alt+F5`: `Start workflow uses the same shortcut as Start Auto Clicker (Ctrl+Alt+F5).`; nothing persisted, the working bindings stayed registered.                                                                                                                                            |
| Invalid text rejected                              | `Ctrl+` for emergency stop: `Emergency stop: Key is empty. Choose a key such as E, F or Space.`; previous value kept.                                                                                                                                                                                                        |
| Empty emergency stop rejected                      | `Emergency stop cannot be unassigned. Give it a shortcut such as Ctrl+Alt+Shift+Pause.`                                                                                                                                                                                                                                      |
| Missing saved id rejected on save                  | `hotkeyMacroId = m-does-not-exist`: `That macro can no longer be selected (...). Choose a saved macro.`; settings unchanged.                                                                                                                                                                                                 |
| Dashboard after external start                     | Macro started by `F9` while this window was unfocused: Dashboard showed `● Active`, playback `Playing`, and the emergency-stop control present; after `F10`, `H` was released and the OS state was clear.                                                                                                                    |
| Persistence after restart                          | Full normal close and relaunch: `schemaVersion` 4, `F5/F6/F1`, `F7/Shift+F8/F2`, `F9/F10/F4`, workflow `J/K/L`, `hotkeyMacroId = m-hotkey-held`, `hotkeyWorkflowId = w-hotkey-delay`; `hotkey_status` null (all registered). `F5`/`F6` then produced real clicks against the target.                                         |
| Ten hotkey-triggered runs (resources)              | Before: 20 threads, 349 handles, 5,795,840 bytes private, 29,437,952 working set. After ten Start/Stop pairs and 2 s idle: 20 threads, 349 handles, 5,795,840 bytes private, 29,478,912 working set (+40,960). No clicks after the final stop; every key up; lease probe accepted afterwards.                                |
| Settings UI                                        | Six groups (Emergency stop, Auto Clicker, Key Presser, Macro playback, Workflow Runner, Macro Recording) rendered at 1120×740; all buttons had accessible names; capture fields show the combination before saving. Screenshots: `screenshots/hotkeys-1120x740.png`, `screenshots/hotkeys-clicker-1120x740.png` (untracked). |

Notes and limits of this run:

- One stray `E` sequence and one stray `UP W` / `Escape` appeared in the target log outside the
  bracketed intervals; another automation tool was active on this desktop. No acceptance count above
  includes them, and the preflight was re-run whenever focus or geometry changed.
- The first injected `E` of a hotkey-started Key Presser run carried the hotkey's own `Ctrl+Alt` in
  this run. **That was a real defect, not an inherent limit.** Phase 3A.2 added the shortcut-release
  barrier and re-tested the same case; see the next section. The historical observation is kept here
  rather than rewritten.
- Windows refused two candidate bindings (`Ctrl+Alt+F8`, `Ctrl+Alt+F12`) with `HotKey already
registered`; the UI and backend reported this and kept the previous configuration. The final set is
  listed above.
- In this run global shortcuts did not lock input to a window. All click evidence above used a fixed
  point inside the controlled target with the preflight verifying ownership immediately before the run.
  Phase 3A.2 adds an optional, session-only target lock.

## Phase 3A.2: hotkey isolation and target lock (Windows 11, 1920×1080 at 125%)

Acceptance was run against the release executable rebuilt after the final pending-start cleanup:
`src-tauri/target/release/universal-desktop-automation.exe`, 10,267,136 bytes, built
2026-10-28 23:58:50 local. The desktop was the same Windows 11 build 26100 machine used for 3A.1.

The controlled target was `UDA Key Target (test)`, HWND 5375890, pid 20536. `Preflight.ps1` raised it,
checked its live command line, title and owner, every point's bounds and owner, and foreground before
every input-injecting case. Its ready-file rect was L380 T350; the first preflight found it at L509 T270
and refused the stale point, and it was moved to L300 T250. Later preflights observed L233 T240
(420×260). Each case used the rect returned by its most recent successful preflight, and the test was
refused when a point fell outside. A second target `UDA Key Target (test)`, HWND 723156, pid
24552 at L900 T700, was the new foreground for the focus-loss case. A non-activating foreign test
window, HWND 1116524, pid 24880 at L430 T370 (260×160), was used only to cover the click point.

Bindings came from the persisted schema-4 settings: Key Presser Start `Ctrl+Alt+F6` / Stop
`Ctrl+Alt+F7`, Auto Clicker Start `Ctrl+Alt+F9`, Workflow Start `Ctrl+Alt+F11`, Emergency Stop
`Ctrl+Alt+Shift+Pause`. The selected workflow was `w-lock-nested-macro`, whose Run Macro node plays
`m-1793237832191-2` (`Accept cancel hold`: Q down, 2500 ms, Q up). `hotkey_status` was `null` at the
start of the barrier cases; the timeout case deliberately produced a runtime error and the next fresh
start cleared it.

### Shortcut-release barrier

| Case                                                   | Target-side observation                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start with modifiers held, released within the timeout | Shortcut fired at `04:00:43.231`; `F6` up `.231`; Ctrl up `.582`; **E down `.601`, E up `.701`, no Ctrl/Alt**. `E` arrived 19 ms after the last modifier up and carried `None`. Key Presser status `finished`, 1 successful.                                                                          |
| Hold modifiers beyond the timeout                      | Shortcut fired at `04:00:51.990`; `F6` up `.990`, modifiers released at `53.582`/`53.619`; **no `E` at any point**. Error: `the Key Presser did not start: the shortcut keys were still held after 1.2 s. Release them and press the shortcut again.` Status stayed at its previous `finished` value. |
| Stop while the start waits at the barrier              | Start chord at `04:01:14.313`, Stop chord at `.541`, both while Ctrl+Alt were still down; modifiers released `.665`/`.673`; **no `E`**. A fresh `F6` at `04:01:24.481` then produced `E` down `.849` / up `.951`, proving the cancelled start left no stale pending entry.                            |
| Emergency Stop while the start waits at the barrier    | Start chord at `04:04:31.917`, emergency chord at `32.220`, Ctrl+Alt released `.357`/`.360`; **no `E`**. A fresh `F6` at `04:04:39.817` produced `E` down `.169` / up `.269`, with `hotkey_status` back to `null`.                                                                                    |
| Rapid repeated Start                                   | Four `F6` presses between `04:06:53.889` and `04:06:54.228`, modifiers released `.510`; exactly **one** `E` down `.532` / up `.632`. Status `finished`, 1 successful, not four runs or four presses.                                                                                                  |

### Target lock

Locking to HWND 5375890 returned `locked: true`, pid 20536, process `powershell.exe`, title
`UDA Key Target (test)`, `foreground: true`, `available: true`. The lock is session-only and was not
written to `settings.json`.

| Case                                               | Target-side observation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locked Auto Clicker, fixed 470,400                 | Target owned the point. `F9` start at `04:01:41.662`, last modifier up `.893`; real left clicks arrived at **client (161,112), physical 470,400** at `.914` and `42.031`; status `finished`, 2 successful. No input before the barrier passed.                                                                                                                                                                                                                                                             |
| Clicker interval focus loss (final build)          | A continuous 100 ms clicker was started in locked mode; last target click at `04:19:09.743`. The second target activated at `.778`; the target log has **no click after that**, and the backend changed to `error`: `"UDA Key Target (test)" is not in the foreground. Focus it and try again; target lock never changes focus for you.` (71 successful, 1 failed). The newly focused target logged only `FOCUS activated`, no mouse event.                                                                |
| Foreign window covers the click point              | The no-activate overlay owned `(470,400)` in 5/5 `Watch.ps1` samples while HWND 5375890 stayed foreground. Clicker start was refused before any mouse event: `Another window covers the point (470, 400). Bring the target to the front or turn off target lock.` The target log contains only the shortcut's own key events, no `MOUSE` line.                                                                                                                                                             |
| Focus lost during a held key in a nested Run Macro | Workflow `F11` at `04:03:40.714`; Q down `04:03:40.969`. The second approved target activated at `04:03:41.593`; **Q up arrived there at `.596`, 3 ms later**. The original target logged no release because it was no longer focused; the newly focused target received the release, not a new press. Workflow status `failed`: `Run macro failed: Macro "Accept cancel hold" failed: "UDA Key Target (test)" is not in the foreground. Focus it and try again; target lock never changes focus for you.` |
| Emergency Stop during a held key                   | Workflow `w-accept-hold` pressed E at `04:09:48.586`. The helper's emergency-down timestamp was `.644`; **E up at `.649`, 5 ms later**, Pause up `.713`; workflow `stopped` at node `k-1`. OS state afterwards: Control, Shift, Alt, E, Q, H and Pause all up.                                                                                                                                                                                                                                             |
| Unlocked mode                                      | With target lock off, a hotkey start still delivered `E` down `04:08:36.034` / up `.135` with no modifiers, and `input_safety_status` reported `locked: false`. This preserves the pre-3A.2 behavior.                                                                                                                                                                                                                                                                                                      |

### Repeated runs and resources

Two measured batches of 20 hotkey-started Key Presser runs were made after the target-lock cases. Every
run passed its preflight and delivered exactly one `E` down/up pair (first batch: 20/20). The second
batch also produced 20/20 successful starts. Measurements are from the app process only; WebView2 child
processes are separate.

| Point                    | Threads | Handles | Private bytes | Working set |
| ------------------------ | ------- | ------- | ------------- | ----------- |
| Before batch 1           | 20      | 344     | 5,537,792     | 30,068,736  |
| After batch 1 (2 s idle) | 20      | 351     | 5,558,272     | 30,224,384  |
| Before batch 2           | 20      | 351     | 5,558,272     | 30,224,384  |
| After batch 2 (2 s idle) | 17      | 345     | 5,783,552     | 30,212,096  |

Thread count did not grow (it fell as WebView2 retired idle threads), and handles returned below their
pre-batch value. Private bytes grew by 245,760 over 40 starts, mostly in the second batch; this is a
small allocator/runtime delta, not a claim of flat memory. No synthetic key or button remained down,
and the lease was reusable after the focus-loss failure (the recovery clicker run above started and
completed).

Idle sampling over 5.01 s measured 0.0156 CPU-seconds, **0.312% of one core**, with 17 threads, 345
handles, 5,783,552 bytes private and 30,216,192 bytes working set. The app polls the hotkey-error status
every 2 s and the Input safety status every 1.5 s while Settings is open, so idle CPU is not zero. No
busy loop or extra process is added by the safety layer.

End-to-end input latency with target lock was indistinguishable from unlocked at the target log's 1 ms
resolution: locked `E` arrived 19 ms after the last modifier up; unlocked `E` also arrived 19 ms after
it. That includes the barrier's 15 ms settle interval, one preflight and the per-action identity check.
No separate microbenchmark is claimed for the check itself.

### Other failure cases and deterministic coverage

An earlier pass on the same build lineage, before the pending-start cleanup, exercised the remaining
failure paths with target-side evidence: a target closed during macro playback ended the run with no
input afterwards; a normal window close during a held key released it in 35 ms; focus loss during a
held key released it in about 1 ms; and focus loss during a 15 s Delay ended the workflow before its
next key node and released the lease. Those cases are not repeated in the table above because the
cleanup-only change did not touch their paths.

Deterministic Rust coverage for the new layer lives in `src-tauri/src/input/safety.rs` (17 tests) plus
the trigger-key mappings in `hotkeys.rs`. It covers barrier success, timeout, cancellation, left/right
modifier variants, target identity mismatch, disappearance, foreground loss, occluded and out-of-bounds
points, current-cursor validation, guarded press/release behaviour, focus loss during a held macro
key, and focus loss during an Auto Clicker start delay/interval. The total suite is 252 passed Rust
tests (5 real-input smoke tests ignored by default) and 124 frontend tests, including the five Input
safety component tests.

### UI and visual check

Settings → Input safety rendered at 1400×925 physical (1120×740 logical): heading, explanation, lock
checkbox, target picker with 13 options (title, process name, PID, foreground marker), apply and refresh
buttons, status panel and missing-target/focus warnings. The screenshot is
`screenshots/3a2-input-safety.png` (untracked). The controls are labelled and keyboard-reachable through
their native checkbox/select/button elements; frontend tests cover window listing, lock/unlock, missing
selection and disappeared-target feedback.

### Limits of this acceptance

- One Windows 11 machine and one 125% display. The release build is unsigned.
- The target lock is Windows-only and session-only. It requires the target to be foreground and never
  raises or focuses it.
- A focus change can occur after the last check and before `SendInput`; that race is inherent to
  user-mode checking. The app stops and releases at the next check.
- The barrier times out after 1.2 s. Holding the shortcut keys longer aborts the start rather than
  waiting indefinitely, and the app never releases the user's physical keys.
- The acceptance target is a PowerShell WinForms app; a locked process must be non-elevated, because
  UIPI still prevents input to elevated windows from this process.
- No attempt was made to verify anti-cheat, protected or elevated windows; those are out of scope.

## Phase 3B.1: variables, branches and loops (accepted on Windows)

Acceptance ran against the release executable rebuilt after the canvas fix below, on Windows 11
(build 26100), 1920×1080 at 125%, with the controlled `UDA Key Target (test)` window and the
session-only target lock. Every scenario used the existing DPI-aware preflight; no unrelated window
was activated, and the target log was cleared before each input measurement.

### Branching, loops and joins

| Scenario                                         | Real-Windows result                                                                                                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flag == other`, true branch                     | Exactly one `E` DOWN/UP pair, no `Q`; runtime `branch: "true"`; run completed in 2 steps.                                                                               |
| `flag == other`, false branch                    | Exactly one `Q` DOWN/UP pair, no `E`; runtime `branch: "false"`; run completed in 2 steps.                                                                              |
| Counted Loop 5×, body Mouse Click → Delay 100 ms | Exactly five left clicks at target client `(111,42)`, 99–103 ms apart, none after completion; 16 steps, `branch: "exit"`, completed.                                    |
| Counted Loop 0×                                  | No input; one loop step with `branch: "exit"`; completed.                                                                                                               |
| While `counter < 3`: Set 0, E, increment         | Exactly three `E` DOWN/UP pairs; live samples reported iterations `1,2,3`; final `counter = 3`; 11 steps.                                                               |
| Nested counted loops 2×2                         | Exactly four `E` DOWN/UP pairs; 13 steps; 35 trace rows; no extra execution at either exit.                                                                             |
| Two branches rejoin at one Delay                 | The shared Delay logged one start and one completion per run; true run pressed `E`, false run pressed `Q`; 3 steps each.                                                |
| Run Macro inside a 3× Loop                       | The saved `WF mixed input` macro ran exactly three times; target log shows click, `Q` DOWN, `Q` UP three times in order; 945 ms total; no deadlock, all input released. |

The live editor showed the joined Delay as the active node while the Condition retained its `true`
branch marker (`screenshots/3b1-live-branch.png`).

### Invalid graphs

All ten graphs were rejected by `workflow_run` before execution; the target log stayed empty. Exact
messages:

| Case                        | Backend rejection                                                                                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Uncontrolled cycle          | `"If true is true" is part of a cycle. Only a Loop's Body back-edge may repeat.`                                                                                                          |
| Invalid loop back-edge      | `A Loop needs exactly one Body back-edge into its body input (has 0).`                                                                                                                    |
| Missing branch output       | `A Condition needs one True and one False connection (True 1, False 0).`                                                                                                                  |
| Duplicate output connection | `A Condition needs one True and one False connection (True 2, False 1).`                                                                                                                  |
| Undefined variable          | `Node "If missing is true": the variable "missing" is not declared.`                                                                                                                      |
| Invalid operand types       | `Node "If 1 == "one"": cannot compare a number with a string. Both sides must have the same type.`                                                                                        |
| Unreachable executable node | `"Wait 1 ms" is not connected to the Start path.`                                                                                                                                         |
| Missing End                 | `Add an End node: the workflow needs one.`                                                                                                                                                |
| Invalid iteration limit     | `Node "Loop 1001×": set a loop count from 0 to 1000.`                                                                                                                                     |
| Malformed schema            | `This is not a valid workflow file: EOF while parsing a value at line 1 column 19`; schema 99: `This workflow uses schema version 99 (this build supports 2). Update the app to open it.` |

### Cancellation, safety and limits

| Scenario                                   | Measured result                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stop during a long repeating loop          | `stopped` 19 ms after the request; step count froze at 6 and elapsed at 475 ms; still frozen 600 ms later.                                                   |
| Emergency Stop during a held `E` in a loop | `E` DOWN `02:58:47.969`; chord main key at `.825`; `E` UP at `.833` — **8 ms**; state `stopped`; OS key state showed all keys up.                            |
| Focus loss during a held `Q`               | Target lock failed the run; `Q` was released on the newly focused controlled target 7 ms after that window activated (`01.524` → `01.531`); no second press. |
| Target closed during a 5 s wait            | Run failed at the Delay node with the target-lock message and injected no click.                                                                             |
| Stop during a nested macro                 | `Q` released 8 ms after Stop; state `stopped`; no later macro event.                                                                                         |
| Maximum-step exhaustion                    | Failed at exactly `step = 100000` after 3265 ms and 524 iterations; trace stayed at 50 rows.                                                                 |

A separate focus-steal by an unrelated “System Doctor” window mid-hold also produced a clean failure:
`Press E failed: ... target lock never changes focus for you.`, with `E` released and no further input.
The workflow timeout (one hour) was **not** exercised end to end; reaching it would require a
real one-hour run. The step limit and cancellation paths above are the bounded failure evidence.

### Global hotkeys

- `Ctrl+Shift+F9` started the branching workflow while its modifiers were physically held for 700 ms.
  `E` DOWN arrived at `03:05:32.459`, after both modifiers were released (`.409`/`.440`), with **no**
  modifiers on the event. The `true` branch completed.
- `Ctrl+Shift+F10` stopped a hotkey-started long loop: state `stopped`, step 34 and elapsed 3310 ms
  frozen thereafter.
- Emergency Stop remained functional (held-key row above). Existing shortcut defaults were not changed.

### Editor, persistence and compatibility

- Variables, Condition nodes, counted and while Loops, named `true`/`false`/`body`/`exit` ports and a
  shared join were all created through the real Workflow Builder and saved.
- Renaming a variable by typing kept focus on the same input; the saved value was `attempts`.
- The app closed normally in 100 ms and was relaunched from the release executable. Before/after
  snapshots were byte-identical for IDs, node/edge arrays, variables, condition operands and loop
  configurations. `graphsEqual=true`; the selected hotkey workflow still resolved.
- A schema-1 workflow (`Accept persistence`, 5 nodes / 4 edges) opened and ran unchanged: one click,
  one `E` pair, completed. It was not rewritten; the file remained `schemaVersion: 1`.
- At 1120×740, 1280×720 and 900×600 a fresh open fitted all 6 nodes and 6 edges, with no horizontal
  overflow; the loop inspector and condition editor remained reachable. Screenshots:
  `screenshots/3b1-1120x740.png`, `screenshots/3b1-1280x720.png`, `screenshots/3b1-900x600-fresh.png`.
- The UI execution trace showed exactly 50 entries after repeated loops.

### Canvas defect found and fixed

Switching from one saved workflow to another reused the previous React Flow viewport. Start and End
could sit outside it before React Flow measured them, so their nodes stayed hidden and the edges
touching them disappeared; Fit View could not recover unmeasured nodes. The canvas now remounts per
saved document (`key={editor.meta.id}`), so every open starts with a fresh measurement and fit. A
frontend regression test opens two workflows and asserts the canvas remounts.

### Resource soak

Fifty input-free graph runs (a 10-iteration Loop with Increment and Delay 0) all completed in 213 ms:

| Measure        | Before   | After burst | After 2.5 s idle |
| -------------- | -------- | ----------- | ---------------- |
| Threads        | 17       | 17          | 17               |
| Handles        | 329      | 329         | 329              |
| Private memory | 5.14 MB  | 5.52 MB     | 5.52 MB          |
| Working set    | 28.54 MB | 28.83 MB    | 28.83 MB         |

Deltas after idle: 0 threads, 0 handles, +0.38 MB private, +0.29 MB working set. This is small but
not zero growth. The recorder lease was accepted immediately afterwards, proving the workflow
released input ownership.

Evidence JSON and logs are in `.uda-test/evidence/3b1-*.json`; the reusable drivers are
`scripts/3b1-*.js`, and the soak wrapper is `3b1-soak.ps1`.

### Limits of this acceptance

- One Windows 11 machine at 125% scaling. macOS, Linux, other DPI settings and elevated targets were
  not exercised.
- The one-hour execution timeout was not reached; its code path is covered only by inspection and the
  bounded step-limit test above.
- A focus change can still occur between the last foreground check and `SendInput`; the app fails and
  releases at the next check, as observed.
- The target lock remains session-only and Windows-only.

## Phase 3B.2: templates, simulation and reliability (accepted on Windows)

Acceptance ran against the release executable rebuilt after the fixes below, on Windows 11 (build
26100), 1920×1080 at 125%, with the controlled `UDA Key Target (test)` and the session-only target
lock. The target log was cleared before every input measurement. Setup for each input case was the
existing DPI-aware `Preflight.ps1` (identity, geometry, point ownership and foreground), never a
foreign window.

### Templates, undo/redo and validation

| Scenario                                   | Real-Windows result                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Four templates created through the gallery | Simple click loop 5 nodes/5 edges, Keyboard sequence 5/4, Conditional action 5/5 with `flag:boolean`, Counter-based repetition 6/6 with `counter:number`; all `workflow_check` results empty; saved clean                                                                    |
| Template reopen                            | Every workflow reopened with the same id, node/edge counts and variables; they survived a full app restart                                                                                                                                                                   |
| Complex undo/redo                          | Added a Delay, connected both ends, dragged it and changed 500→250 ms. Five undos reversed duration, position, both edges and the node; five redos restored all of them. Saved and reopened after restart with the same 3 nodes, 2 edges, duration 250 ms and moved position |
| New workflow state                         | A blank New is marked **Unsaved changes** until Save; `workflow_new` only mints the document in memory (previously it incorrectly said **Saved**)                                                                                                                            |
| Missing False branch                       | Issue panel: `A Condition needs one True and one False connection (True 1, False 0).` / `Connect both the True and False outputs to a node or to End.` / **Select this node** focused and selected the Condition                                                             |
| Unset variable field                       | `Node "Set  = 0": the variable "" is not declared.` became `choose a variable to store the value in.`; the inspector warning was `Choose an existing variable.`                                                                                                              |
| Invalid Run                                | Run was refused before any input; target log stayed empty                                                                                                                                                                                                                    |

### Simulation

The simulation fixture was 8 nodes / 9 edges: a counted Loop of 3 containing Run Macro (`WF mixed
input`), a numeric Condition and a shared Delay join, then End. It was opened through the library and
started with **Simulate**.

| Check        | Result                                                                                                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branches     | Condition trace reported `branch true` on all three iterations; no False path                                                                                          |
| Variables    | Final runtime `counter = 3`; live value displayed                                                                                                                      |
| Loops        | Loop frames reported iterations 1, 2 and 3; `branch: "exit"` at completion                                                                                             |
| Run Macro    | Three simulated start/completed pairs; the playback engine was not called                                                                                              |
| Input        | Target log did not change: zero synthetic mouse or key events                                                                                                          |
| Trace        | 41 rows for the run; `mode: simulation`, UI banner **Simulation — no input sent**                                                                                      |
| Cancellation | Stop request 43 ms after start, state `stopped` at 64 ms (**21 ms** cancellation); step froze at 1144 and was unchanged 400 ms later; trace stayed at its 50-row bound |
| Transition   | The same workflow then ran for real: completed in 976 ms, 17 steps, `counter = 3`                                                                                      |

### Real execution and hotkeys

The real run delivered exactly three saved-macro executions to the target: three `MOUSE` lines at
target client `(81,12)`, then three `Q` DOWN/UP pairs in order, with no extra event and no modifiers.
The workflow completed; all OS key state read `up` afterwards. This is the same fixture that had
just been simulated, so no stale simulation state leaked into the real run.

- `Ctrl+Shift+F9` started Conditional action while Ctrl and Shift were physically held for 700 ms.
  E DOWN arrived at `04:24:15.710`, after both modifiers came up (`.653`/`.687`), with no modifiers.
  State completed, `branch: "true"`, exactly one E DOWN/UP pair and no Q.
- `Ctrl+Shift+F10` stopped a hotkey-started long run; state became `stopped`, the step count froze and
  no keys remained down. The hotkey selection was restored afterwards.

### Safety regressions

| Scenario                                 | Measured result                                                                                                                                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Emergency Stop during a held E in a loop | E DOWN `04:14:04.522`; emergency chord began at `.610`; E UP at `.615` (**5 ms** after the chord, 93 ms after DOWN); state `stopped`; OS key state clear                                                               |
| Focus loss during a held E               | E DOWN `04:11:32.588`; the second controlled target took focus at `04:11:34.068`; E UP arrived there at `.072` (**4 ms**); run failed with the target-lock message and no further action                               |
| Lease conflict                           | While the workflow held input, `clicker_start` was refused: `the Workflow Runner is already running a workflow. Stop it before starting the Auto Clicker.` Clicker stayed idle; Stop completed in 18 ms and released E |
| Locked target disappears                 | The run failed before input with `The locked target window is no longer available. Select another window or turn off target lock.`; no key or click was sent                                                           |

### Deterministic timeout

Rust tests use `ExecutionClock::simulated` instead of sleeping:

- 1 hour − 1 ms completed; exactly 1 hour failed with the time-limit message.
- A nested loop whose delays cross the limit also failed on the time check.
- A nested loop with zero delays failed on the 100 000-step budget with a 50-row trace.
- Production still uses `MAX_EXECUTION_MS` = one hour; no runtime setting changes it.

### Persistence, migration and imports

- After a full close/relaunch: 37 saved workflows, all four templates, the undo/redo fixture and the
  selected hotkey workflow were present. The undo fixture reloaded as 3 nodes, 2 edges, Delay 250 ms
  and its saved viewport; the hotkey selection still resolved to the same id.
- The schema-1 `Accept persistence` workflow opened (5 nodes / 4 edges), passed `workflow_check` and
  the on-disk file stayed `schemaVersion: 1`; it was not rewritten just by opening.
- Export produced 1105 bytes; import created a new id (`w-1793334234282-2`) with the same 3 nodes and
  2 edges, while the original stayed at 3 nodes / 250 ms. A malformed import was rejected with
  `This is not a valid workflow file: EOF while parsing a value at line 1 column 19` and the library
  count did not change.

### Layout and graph size

| Window   | Client   | Result                                                                                                                                                                                             |
| -------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1120×740 | 1106×703 | No horizontal overflow; toolbar, canvas, variables and issues reachable                                                                                                                            |
| 1280×720 | 1266×683 | Same stacked layout; all controls reachable                                                                                                                                                        |
| 900×600  | 886×563  | No horizontal overflow; 6-node template required scrolling, but **Fit view** scaled to 0.334 and placed all six nodes inside the 567 px canvas; inspector and loop controls reachable by scrolling |

Screenshots are `screenshots/3b2-1120x740.png`, `3b2-1280x720.png`, `3b2-900x600-fit.png` and
`3b2-100-nodes-1280x720.png` (untracked).

| Graph                 | Open to 50/100-node render | Authoritative check |
| --------------------- | -------------------------- | ------------------- |
| 52 nodes / 51 edges   | 48 ms                      | 2.5 ms              |
| 102 nodes / 101 edges | 52 ms                      | 2.6 ms              |

The issue panel showed **Checked** about 400 ms after opening, dominated by its 350 ms debounce. No
horizontal overflow at either size. These are single-run observations, not a performance claim.

### Resource soak

Fifty simulations followed by twenty real, input-free runs of a 10-iteration Loop with a 1 ms Delay:
all 70 completed; simulation wall time ≤4 ms, real wall time ≤26 ms. The lease probe (a real
Auto Clicker start) was accepted after the burst.

| Measure        | Before   | After burst | After 2.5 s idle |
| -------------- | -------- | ----------- | ---------------- |
| Threads        | 20       | 20          | 20               |
| Handles        | 308      | 310         | 310              |
| Private memory | 6.21 MB  | 6.20 MB     | 6.23 MB          |
| Working set    | 27.54 MB | 27.73 MB    | 27.76 MB         |

Deltas after idle: 0 threads, +2 handles, +0.02 MB private, +0.22 MB working set. Growth is small but
not zero. The target log gained one focus line and no synthetic input.

### Defects found and fixed

1. A run result was global, so switching to a newly created workflow still showed the previous
   workflow's `Simulation complete` banner, completion state and live variables. Runtime display is
   now scoped to the matching workflow id.
2. `workflow_new` only creates an in-memory document, but the editor showed **Saved**. A blank new
   workflow is now an unsaved draft until Save.
3. A refused start (target lock or lease) left the previous run's progress and workflow name in
   `workflow_status`. The controller now resets the status to the attempted workflow, empty progress
   and the refusal message; a regression test covers it.
4. An unset variable field produced `the variable "" is not declared.` Frontend and backend now say
   `choose a variable…` and point at the same node. Regression tests cover both sides.

### Automated suite

After the fixes, `cargo test` reported **278 passed** (plus 5 real-input smoke tests ignored by
default), and `npm test` reported **146 passed** in 12 files. `cargo fmt --check`, `cargo clippy
--all-targets -- -D warnings`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run
build` and `npx tauri build --no-bundle` all exited 0. The simulation and timeout tests use fake
devices and the simulated clock.

### Evidence and reusable drivers

- `scripts/3b2-template-create.js`, `3b2-template-reopen.js`, `3b2-template-simulate.js`
- `scripts/3b2-undo.js`, `3b2-create-size-fixtures.js`, `3b2-size-perf.js`
- `scripts/3b2-create-sim-fixture.js`, `3b2-simulate-fixture.js`, `3b2-cancel-sim.js`
- `scripts/3b2-create-long-sim.js`, `3b2-real-run.js`, `3b2-lease-conflict.js`, `3b2-soak.js`
- `3b2-soak.ps1`; evidence JSON/out files are in `.uda-test/evidence/3b2-*` and `3b2-final-*`

### Limits of this acceptance

- One Windows 11 machine at 125% scaling. macOS, Linux, other DPI settings and elevated targets were
  not exercised.
- The real one-hour execution timeout was not reached; the exact boundary and nested-loop path are
  covered deterministically with the simulated clock.
- Dry run proves graph control, variables and trace semantics, not how an external application would
  react, and its delays are simulated rather than wall-clock waits.
- The 900×600 editor is usable but requires scrolling to the canvas and inspector; it was not
  redesigned into a different layout.
- Undo history is bounded at 100 snapshots and is not persisted across an app restart.
- The target lock remains session-only and Windows-only.

## Phase 3C: release hardening and installer lifecycle (accepted on Windows)

This pass exercised the installed release build against the machine's real
`%APPDATA%\dev.uda.desktop` data, then checked registration failure paths, single-instance
startup, cancellation while input is held, and bounded resource use. It adds no automation
capability and does not change the workflow engine.

### Installer lifecycle and data retention

The data folder held 52 files (9 macros, 42 workflows and `settings.json`). A SHA-256 list of
every file was taken before the new build was installed:

| Step                                                      | Program files / shortcut                                                                                                                                         | Data folder           |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Before install                                            | previous build present                                                                                                                                           | 52 files, hash list A |
| Install the rebuilt NSIS package (per user, no elevation) | executable and Start Menu shortcut installed                                                                                                                     | 52 files, hash list A |
| Launch the installed executable and run the no-input set  | app identity, schema-4 settings, simulation `counter = 3`, target log 9 → 9 lines, lease free; 23 threads / 339 handles / 5.56 MB private / 28.86 MB working set | 52 files, hash list A |
| Uninstall                                                 | program directory, Start Menu shortcut and uninstall entry removed                                                                                               | 52 files, hash list A |
| Reinstall                                                 | app launches again                                                                                                                                               | 52 files, hash list A |

All 52 hashes were identical at every step in the table. Uninstall is deliberately not a data
wipe; deleting `%APPDATA%\dev.uda.desktop` by hand is the only way to remove saved settings,
macros and workflows. A later shutdown in the same session changed one disposable acceptance
workflow file (its `modifiedAt`/content) and nothing else; the pre-test copy was restored from
`.uda-test/3c-backup` when the run finished.

### Single instance

With one release instance already running, a second launch of the same executable exited with
code 0 in **105 ms**; the process count stayed at 1 and the original PID remained. The second copy
asks the existing window to restore and come forward, then exits before creating a webview or
touching input. Two instances would otherwise own independent input leases and compete for the same
global shortcuts. The mutex is Windows-only; other platforms are unverified.

### Hotkey registration failure and emergency fallback

Saving `Ctrl+Alt+Delete` as the emergency stop was refused by Windows: `Emergency stop could not be
registered (...). Another program may be using this shortcut.` With that value still in settings,
the next start could not register the configured emergency stop either, so the app registered the
built-in `Ctrl+Alt+Shift+Pause` instead and reported:

> the configured emergency stop could not be registered either (...); the default
> Ctrl+Alt+Shift+Pause is registered instead.

The fallback was then pressed physically while a workflow held `E`: E DOWN at `21:58:36.194`, the
chord was accepted at `.334`, and E UP followed at `.359` — **24 ms** after the chord, after a
165 ms hold. The workflow was `stopped` at step 2, the OS key state was clear, and the input lease
accepted a fresh start afterwards.

### Cancellation and release while input is held

| Case                             | Target-side result                                                                                | Release and state                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Emergency stop during a held key | E DOWN `21:30:27.049`; emergency chord at `.144`                                                  | E UP `.213` (69 ms after the chord); run stopped                                        |
| Focus loss during a held key     | foreign target activated `21:32:49.996` while E was down                                          | E UP `.000` (4 ms after activation); run failed, lease reusable                         |
| Window close during a held key   | E DOWN `21:48:32.796`; close request `.932`                                                       | E UP `.971` (39 ms); process exited, nothing left down                                  |
| Target window gone during a wait | workflow `failed`; lock stayed enabled; target unavailable                                        | input lease accepted afterwards                                                         |
| Stop during a nested Run Macro   | stop issued with the macro playing; run stopped at 912 ms, 0 completed, 2 trace rows              | state `stopped`, lease reusable                                                         |
| Rapid repeated Start shortcut    | three activations while Ctrl+Shift were held for 600 ms; status was `running` at step 2 mid-burst | final state `stopped`, modifiers released 250 ms after the last trigger, lease accepted |

No case injected input into the foreign window or continued after the stop/failure. The
focus-loss release is the 4 ms observation from this run; the later `keys.log` was overwritten by
subsequent runs, so the retained `3c-focus*.out` files show the trigger and the foreign activation
rather than the key-up line.

### Corrupt settings

A deliberately unreadable `settings.json` was loaded at startup: the app launched on defaults and
kept the bad file. The recovery copy is written to `settings.json.corrupt` before defaults are used
(covered by a Rust unit test, because the real run restored the valid snapshot afterwards). A later
save writes the normal file; it never overwrites the `.corrupt` copy with good data, but only one
recovery generation is kept.

### Bounded resource runs

Fifty workflow opens through the UI/library, then a bounded soak of 50 simulations, 50 workflow
loads, 100 Key Presser cycles and 20 disposable macro playbacks. WebView2 processes are reported
separately because they share browser infrastructure; do not add them to the main process.

| Measure        | 50 opens: before | after burst | after idle | Soak: before | after burst | after idle |
| -------------- | ---------------- | ----------- | ---------- | ------------ | ----------- | ---------- |
| Threads        | 19               | 19          | 19         | 17           | 18          | 18         |
| Handles        | 336              | 336         | 336        | 330          | 333         | 333        |
| Private memory | 6.31 MB          | 6.31 MB     | 6.31 MB    | 5.87 MB      | 5.95 MB     | 5.95 MB    |
| Working set    | 30.46 MB         | 30.46 MB    | 30.46 MB   | 30.12 MB     | 30.22 MB    | 30.22 MB   |

| WebView2 group | 50 opens: before | after burst | after idle | Soak: before | after burst | after idle |
| -------------- | ---------------- | ----------- | ---------- | ------------ | ----------- | ---------- |
| Processes      | 6                | 6           | 6          | 6            | 6           | 6          |
| Private memory | 280.05 MB        | 350.76 MB   | 298.05 MB  | 167.98 MB    | 195.61 MB   | 192.20 MB  |
| Working set    | 501.75 MB        | 574.77 MB   | 522.33 MB  | 383.61 MB    | 410.07 MB   | 407.01 MB  |

Both runs left the app responsive and the lease free. The main process was stable in both. WebView2
memory rose while rendering and only partly returned after idle, so this is **not** a zero-growth
result; the soak added one main-process thread and three handles that remained after idle.

### Defects found and fixed

1. A second app instance could run with its own input lease and compete for global shortcuts. A
   named Windows mutex now makes a second launch exit and ask the existing window to come forward.
2. If the OS refused the configured emergency stop while restoring a previous hotkey set, the app
   could be left with no global stop. Registration now falls back to the emergency stop alone, then
   to the built-in default, and reports the exact chain of failures.
3. A corrupt settings file was silently replaced by defaults and the previous file could be
   overwritten by the next save. The bad file is now copied to `settings.json.corrupt` first.
4. The whole scrolling main area was an `aria-live` region, so a screen reader could re-announce
   every control after each update. Only the visually hidden page name is announced now, and a
   skip-to-content link was added.
5. The "My Automations" navigation entry opened a "coming soon" placeholder. It was removed; the
   workflow library remains the real saved-workflow UI.

### Automated suite

After these fixes, `cargo test` reported **282 passed** (plus 5 real-input smoke tests ignored by
default), and `npm test` reported **149 passed** in 13 files. `cargo fmt --check`, `cargo clippy
--all-targets -- -D warnings`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run
build` and `npx tauri build --no-bundle` all exited 0. The new regressions cover negative
multi-monitor coordinates (kept, not clamped), the built-in emergency fallback, corrupt-settings
recovery, and the accessible app shell.

### Evidence and reusable drivers

- `acceptance.mjs` and `lib/scenario.mjs`: no-input release runner (identity, settings, clean state,
  simulation, lease probe, resource snapshot) with a machine-readable report
- `StartApp.ps1`, `SoakSnapshot.ps1`, `EmergencyBurst.ps1`, `TargetRect.ps1`, `WindowInfo.ps1`,
  `ZOrder.ps1`, `RaiseForeign.ps1`, `FocusAndMeasure.ps1`, `CleanupTestTarget.ps1`,
  `DebugPortProcesses.ps1`
- `.uda-test/evidence/3c-*` holds the reports, data hashes and target-side logs; `.uda-test/3c-backup`
  holds the pre-test copy of the real data folder and is intentionally left untracked

### Limits of this acceptance

- One Windows 11 machine at 125% scaling and one 1920×1080 display. Negative multi-monitor
  coordinates are covered by deterministic Rust tests, not by a second physical monitor.
- Windows-only single-instance mutex; macOS and Linux return the no-op path and are unverified.
- The accessibility changes were checked by DOM/unit tests, not with a real screen reader.
- The installer test used a machine that already had WebView2 and an existing data folder. A first
  install on a clean machine, and the WebView2 bootstrapper path, were not repeated here.
- Uninstall intentionally retains all user data; that is a design decision, not a cleanup failure.
- The `.corrupt` recovery file is one generation and best-effort; if it cannot be written, startup
  still proceeds on defaults.
- Resource figures are single runs, not benchmarks, and WebView2 memory did not return to baseline.

## Phase 3C final installer gate (Windows)

Verified on 2026-10-30 from commit `aa805035d19be2908fffff6a72cbdf243a63ee3d`, on the same
Windows 11 host (1920×1080 at 125%, WebView2 already installed). This gate used the installed
package and no development server.

### Artifacts and payload identity

| Artifact             | Bytes      | SHA-256                                                            |
| -------------------- | ---------- | ------------------------------------------------------------------ |
| NSIS installer       | 2,435,968  | `ca65e727032eac2badafa7eaa734ca2a27488a2200244ff0dce08fdaf8ac0f6f` |
| Release executable   | 10,550,784 | `8618c22456ca9734c600a92b8f6deb79900ec9157cbd6ee417cde36ff836ca33` |
| Installed executable | 10,550,784 | `6c9de97786e64950fffdb15de96c26c119d45c60a5b285faae3d037fb86ba006` |

The installed executable and the tested release executable have the same size and differ at
exactly **three bytes**, offset 8060963: the embedded Tauri bundle marker is `UNK` in the release
executable and `NSS` in the installed payload. Every other byte is identical. The installed binary
also contains the single-instance mutex, emergency-fallback and settings-recovery strings. The
installer and executable are version 0.1.0 and **unsigned**.

### Install, registration and single instance

- Silent per-user install exited 0 in **1.81 s**. The executable appeared at
  `%LOCALAPPDATA%\Universal Desktop Automation\universal-desktop-automation.exe`, with a Start Menu
  shortcut whose target is that executable and whose working directory is the install folder.
- A plain launch from that executable, with no devtools/CDP environment and no development server,
  opened a titled window as PID 18880 and closed with code 0 on the first close request. The data
  hashes were unchanged afterwards.
- The per-user uninstall entry read `Universal Desktop Automation`, version `0.1.0`, with the
  installed `uninstall.exe` as its uninstall command.
- With the installed app already running, a second launch of the same executable exited 0 in
  **173 ms** (vs 105 ms for the earlier release); the process count stayed at 1 and the original
  PID remained.
- Silent uninstall exited 0 in **2.36 s**; within 500 ms the install directory, Start Menu shortcut
  and uninstall registry key were gone. Reinstall exited 0 in **1.10 s**, and the app launched from
  the installed shortcut target.

### Saved-data inventory

All 52 files (9 macros, 42 workflows, `settings.json`) were hashed before install. The first
installed session lost 40 workflow files (see the anomaly note below); the whole folder was then
restored from the pre-test backup, and the original `settings.json` was restored after the two
disposable test selections (clicker mode and workflow hotkey).

| Step                                      | Files | State                                                                                                                                             |
| ----------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before install                            | 52    | hash list A                                                                                                                                       |
| After install                             | 52    | identical                                                                                                                                         |
| After first installed run, before restore | 12    | 9 macros, 2 workflows and settings present; 40 workflows were mid-move during the harness restore (partial view), not deleted; see the P0 section |
| After restoring the backup and settings   | 52    | identical                                                                                                                                         |
| After uninstall                           | 52    | identical                                                                                                                                         |
| After reinstall                           | 52    | identical                                                                                                                                         |
| After plain launch (no CDP)               | 52    | identical                                                                                                                                         |
| Final check                               | 52    | identical                                                                                                                                         |

No macro or workflow content changed. Uninstall retained the data folder by design; deleting
`%APPDATA%\dev.uda.desktop` by hand is still the only removal path.

**Data anomaly, now explained.** During the first installed session, 40 of the 42 workflow JSON
files were briefly absent from the live folder. The NTFS USN journal shows **renames, not deletes**:
42 files were renamed out at `18:29:45`, 40 were renamed back between `18:33:55` and `18:36:17`,
and at `18:39:31` the same 40 were renamed/overwritten while the two newest were truncated in place;
there were **zero `FILE_DELETE` records**. The 12-file observation fell inside that move, and the
two newest files were the ones still visible.
The timestamps coincide with the acceptance backup/restore, not the app's startup, save, delete or
migration paths. The app has no directory-wide delete: the only delete is one validated workflow id
and one `remove_file`. The folder was restored from `.uda-test/3d-backup`; all 52 hashes then
matched list A. See [P0 data-integrity investigation](#p0-data-integrity-investigation) for the
journal evidence, the copy-only profile helper and the 42-file synthetic acceptance.

### Installed-run results

| Scenario                   | Target-side result and backend state                                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auto Clicker, count 3      | direct start produced exactly three mouse clicks; a separate hotkey test sent no click while Ctrl/Alt were held and three clicks after the release at `22:40:46.949`                                                   |
| Key Presser via hotkey     | one clean `E` DOWN/UP pair after the barrier; no `Ctrl`/`Alt` leak into the target                                                                                                                                     |
| Macro playback             | the saved Q-hold test macro played once; target saw Q DOWN/UP with a 2.5 s hold and playback completed                                                                                                                 |
| Workflow Runner            | `w-3b1-hold-e` ran in `real` mode: 3 steps, 8 trace rows, one E DOWN/UP pair with a 2.5 s hold, state `completed`                                                                                                      |
| Emergency Stop during `E`  | E DOWN `22:41:28.293`; chord first modifier `29.293`, Shift `29.554`, E UP `29.651` — **97 ms** after the final chord key (358 ms after the first modifier), 1.36 s after E went down; state `stopped`, lease reusable |
| Global Stop during `E`     | E DOWN `22:40:40.456`; Stop chord `41.725`, E UP `41.804` — **79 ms** after the chord; state `stopped`                                                                                                                 |
| Normal shutdown during `E` | E DOWN `22:42:47.921`; close request `49.221`, E UP `49.263` — **42 ms**; process exited, no key left down                                                                                                             |
| Dry run after reinstall    | 6/6 no-input acceptance passed; counter = 3, trace 41, target log 7 → 7 lines, lease free                                                                                                                              |

### Resource sample

After reinstall, the app was navigated through seven pages three times, then ran five simulations
(17 steps, counter 3, trace 41, 4–5 ms wall time each). Main and WebView2 figures are separate.

| Measure        | Main before | Main after | Main idle (3 s) | WebView2 before | WebView2 after | WebView2 idle |
| -------------- | ----------- | ---------- | --------------- | --------------- | -------------- | ------------- |
| Processes      | 1           | 1          | 1               | 6               | 6              | 6             |
| Threads        | 18          | 18         | 18              | —               | —              | —             |
| Handles        | 338         | 338        | 338             | —               | —              | —             |
| Private memory | 5.95 MB     | 6.52 MB    | 6.52 MB         | 236.49 MB       | 337.29 MB      | 251.14 MB     |
| Working set    | 29.57 MB    | 30.26 MB   | 30.27 MB        | 473.49 MB       | 575.01 MB      | 490.70 MB     |

Main-process thread and handle counts were stable; private memory settled **+0.57 MB** and working
set **+0.70 MB** above the start. WebView2 settled **+14.65 MB** private and **+17.21 MB** working
set above the start. This is not a zero-growth result. The post-reinstall no-input acceptance also
reported 23 threads, 337 handles, 5.32 MB private and 28.68 MB working set for the new process.

### Classification

**Ready for personal beta** on this Windows machine. The final package installs, runs without
development tooling, exercises all four automation paths, preserves the 52-file data inventory and
releases held input on stop, emergency stop and normal shutdown. It is **not** a general-availability
claim: a clean machine without WebView2 or an existing data folder, a second physical monitor,
mixed-DPI setups, a real screen reader and code signing remain untested or unavailable.

## P0 data-integrity investigation

Investigated on 2026-10-30/31 after the installed gate observed 12 files where 52 were expected. The
real profile was preserved; all reproduction used a disposable synthetic profile.

### Finding

The 40 workflow files were **not deleted**. The read-only NTFS USN journal for `18:25–18:45` local
contains 376 records for the 42 saved workflow names and **zero `FILE_DELETE` records**:

| Time (local)      | Records | Meaning                                                                                 |
| ----------------- | ------: | --------------------------------------------------------------------------------------- |
| 18:29:45          |     168 | 42 files renamed out of the live folder (`RENAME_OLD_NAME`)                             |
| 18:33:55–18:36:17 |      40 | 40 files renamed back into the live folder (`RENAME_NEW_NAME`)                          |
| 18:39:31          |     168 | 40 renamed/overwritten plus 2 truncated in place; the two files that had stayed visible |

The new-name records point at the live `workflows` directory. The timestamps coincide with the
acceptance backup/restore, and the two newest files were the two visible during the partial snapshot.
The exact shell process that issued the renames cannot be named: USN records carry no PID, and file
access auditing / process ETW was not enabled before the event. The evidence is still sufficient to
reject an application delete: `WorkflowStore::delete` validates one id and calls `remove_file`, the
list path only reads, saves use a temp file plus rename, and there is no startup, shutdown or
migration bulk deletion. No app path loops over the library.

Qualified conclusion: this was a **backup/restore move made while the app was running**, not an app
data-loss defect. The previous "unexplained disappearance" wording was wrong; it has been replaced
with the journal result above. The residual risk is procedural: an ad hoc backup command can still
produce a partial view, and the app has no automatic backup of its own.

### Prevention

- [Profile.ps1](Profile.ps1) is the supported backup/restore helper. `Backup` copies a stopped
  profile to a new store; `Restore` copies only files named by the store manifest and deletes
  nothing; `Verify` is read-only. Every action writes or checks a SHA-256 manifest.
- `Profile.ps1` refuses `Backup` and `Restore` while `universal-desktop-automation` is running. A
  test while the debug app was open exited 1 with the PID in the message.
- `UDA_TEST_DATA_DIR` is a **debug-build-only** seam for acceptance. A release build does not
  compile it. The shipped NSIS package remains the tested `aa80503` artifact; this seam and its
  regression test are the only production-source additions after that build, and they do not change
  release behaviour. Release rebuilds can differ byte-wise from PE/build metadata, so compare the
  tested artifact, not a later rebuild hash.
- [make-synthetic-profile.js](scripts/make-synthetic-profile.js) creates 42 fresh Start → Delay →
  End schema-2 workflows without copying personal data.

### Regression coverage

`a_forty_two_workflow_library_only_changes_the_intended_document` in
`src-tauri/src/workflows/store.rs` saves 42 workflows, then proves:

- a malformed file is skipped by the list view and never removed;
- a failed import leaves all 42 and the malformed file alone;
- a failed overwrite leaves the previous file byte-for-byte intact;
- one explicit delete removes exactly one file;
- rename keeps the id, duplicate adds one, and every unrelated file remains;
- the broken file still exists after all of those operations.

Current suite after this regression: **283 Rust tests**, **149 frontend tests**; formatting, Clippy,
typecheck, lint, production build and the Tauri release build pass.

### Synthetic acceptance

Fresh profile generated by the synthetic script, debug app pointed at it with `UDA_TEST_DATA_DIR`:

| Check                              | Result                                                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Initial library                    | 42 workflows; UI library 42 buttons, `Synthetic workflow 000` … `041`                                                 |
| Save / rename / duplicate / delete | 42 → 43 → 43 (same id) → 44 → 42; probe and copy gone                                                                 |
| Simulation                         | `completed`; mode `simulation`; 1 step; trace 2                                                                       |
| Real input                         | target lock `available`; preflight OK; exactly one `E` DOWN/UP pair; status `completed`, mode `real`, 1 step, trace 2 |
| After normal close                 | 42 files; manifest verified; all 42 hashes byte-identical; 0 `.tmp` files                                             |
| Backup / restore probe             | delete one + corrupt one → restore → 42 files, byte-identical                                                         |
| Real profile                       | 52 files, hashes identical to the pre-test manifest                                                                   |

No unrelated window received input. The target was the verified `UDA Key Target (test)` window; the
real-input step was preceded by a passing foreground/geometry preflight and a target lock.

### Remaining risk

- The moving process is inferred from timing and directory identity, not attributed by PID. Keep the
  qualified conclusion unless process-level file auditing is enabled for a future reproduction.
- `Profile.ps1` prevents the known harness mistake; it cannot stop a user or another tool from
  moving files while the app is open. Continue backups during personal beta.
- The app does not keep an automatic library backup. A true external delete with auditing disabled
  would look like missing files; the single-id delete API is not a bulk-delete path.

## Phase 3D development MCP acceptance

Run on 2026-10-31 against the debug build on a disposable 42-workflow profile, with the approved
`UDA Key Target (test)` window. The MCP server is a separate development package; the installed
release and the real profile were not used. Raw evidence is under
`tools/uda-dev-mcp/evidence/` (ignored by git).

### Freebuff discovery and live invocation

A fresh Freebuff CLI session started at the repository root with `--trust-agents` discovered the
repository MCP entry and invoked `uda_get_state` once:

```text
▸ Uda-Dev  Uda Get State
outcome: ok
pid: 14880, debug: true
dataRoot: ...\tools\uda-dev-mcp\work\profiles\acceptance
```

The same session was not used to change files or run commands. The already-open Freebuff Desktop
session kept its startup tool list; a new Desktop session is required to see `Uda-Dev`. Protocol
discovery with `scripts/probe.mjs` listed exactly the six tools and their schemas. This is a real
Freebuff invocation, not only an in-memory SDK test.

### Live scenarios

`scripts/run-acceptance.mjs` runs the input-free set; `real-branch-true` was run separately with the
target foreground. All twelve fixed scenarios passed on the final run:

| Scenario                | Observed result                                                         |
| ----------------------- | ----------------------------------------------------------------------- |
| `state`                 | debug app pid reported, mode `completed`, lease `null`, target unlocked |
| `validate-good`         | valid, 4 nodes / 4 edges, 5.2 ms                                        |
| `validate-bad`          | invalid, `Add an End node: the workflow needs one.`                     |
| `schema-migration`      | schema 1 valid; no rewrite                                              |
| `dry-run-condition`     | 3 steps, branches `[true]`, one simulated key press, mode `simulation`  |
| `dry-run-counted-loop`  | iterations `[1,2,3]`, three body completions, 7 steps                   |
| `dry-run-variable-loop` | counter 3, three simulated key rows                                     |
| `dry-run-nested-loop`   | outer `[1,2]`, inner `[1,2,1,2]`, four delay completions                |
| `dry-run-macro`         | three `Run Macro` completions, counter 3, trace 41 rows                 |
| `profile-integrity`     | 44 files; digest `5bc0eae…b9b04` before and after                       |     | `resource-soak` | 50/50 simulations completed; lease `null`; main 4.80→4.78 MB private, 32.46→32.45 MB working set |
| `real-branch-true`      | target log 13→16 lines; exactly 1 `E` down/up; 0 `Q`; mode `real`       |

No simulation or dry run held the input lease. The real run acquired the target lock, passed the
foreground/geometry preflight and released both the lease and the lock after completion. No
unrelated window was the target of an event.

### Tool and safety checks

| Check                                       | Result                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Six-tool discovery and schemas              | exactly `uda_get_state`, `uda_validate_workflow`, `uda_run_test`, `uda_get_evidence`, `uda_get_resources`, `uda_cleanup_test` |
| Unknown scenario / parameters               | structured `INVALID_SCENARIO` / `INVALID_ARGUMENT`, no app call                                                               |
| Real profile and release build              | `REAL_PROFILE_WRITE_REFUSED` and `UNSUPPORTED_PLATFORM`, no scenario run                                                      |
| Path traversal, symlink and junction escape | `PATH_REFUSED`; real-path checks confined to evidence/profile roots                                                           |
| Unrelated PID                               | `UNRELATED_PROCESS`                                                                                                           |
| Restarted MCP session                       | earlier run cannot be claimed for cleanup                                                                                     |
| `closeApp` on an unowned app                | `CLEANUP_REFUSED`; app remains running                                                                                        |
| Active run cleanup                          | stops the workflow and clears the session's active-run slot                                                                   |
| Oversized result                            | text and structured content bounded, run ID retained                                                                          |

### Resource and latency measurements

`scripts/bench.mjs` ran 50 state queries, 20 validations and 20 input-free counted-loop runs against
the same debug app:

| Measure                 | Result                                                          |
| ----------------------- | --------------------------------------------------------------- |
| MCP connect / discovery | 482.7 ms / 8.6 ms                                               |
| State query (50)        | median 185.6 ms, p95 191.5 ms, 3 671-byte result                |
| Validation (20)         | median 172.7 ms, p95 190.3 ms, 375-byte result                  |
| Input-free run (20)     | 20/20 passed; median 719.9 ms, p95 769.3 ms, 1 450 B            |
| Idle MCP after the run  | 11 threads, 196 handles, 32.77 MB private, 64.30 MB working set |
| Idle CPU (5.5 s)        | below process CPU resolution; reported 0.0%                     |

No MCP child process remained after the client closed; the Windows process table was checked for a
surviving `uda-dev-mcp` Node child. The app resource soak above separately shows the debug app's
own memory was stable across 50 runs.

### Harness fixes found by this acceptance

- `Preflight.ps1` and `FocusAfterHold.ps1` invoked a nested PowerShell through a bare `powershell`
  or `Process.MainModule`; under the MCP SDK's minimal environment the former could not resolve
  and the latter could not start, so the target was never raised. Both now use `$PSHOME` and
  `ProcessStartInfo`/`Start-Process`, and the failure no longer hides its exit code. Re-run under
  the sanitized environment: `PREFLIGHT OK hwnd=10159948 pid=16032 title='UDA Key Target (test)'`.
- The first MCP scenario assertions counted both `started` and `completed` trace rows and treated
  the non-branch `started` condition row as a branch. They now count `completed` events and only
  rows whose event starts with `branch`; the live results above are from the corrected assertions.

### MCP suite and limits

`cd tools/uda-dev-mcp && npm test` passes **41** unit/security tests with no app. The current full
project suite is **301 Rust tests**, **153 frontend tests** and 41 MCP tests.

Limitations: the MCP is Windows-only, debug-build-only for test runs, and does not launch or close
its own app or target. A running Freebuff Desktop session must be restarted to pick up the project
MCP entry. The MCP no longer exposes a real-input scenario; Phase 4A.3 retired it because it was a
second, weaker gate. Phase 4A.5-F removed the PowerShell native boundary as well; future real
acceptance must use the application's Rust guarded path. Evidence is
retained until pruned manually and is excluded from git.

## Phase 4A: window-relative acceptance (Windows)

Run against the debug build from the Phase 4A working tree, a fresh synthetic profile, the approved
`UDA Key Target (test)` window and the existing preflight gate. Every counted case below was
preceded by `PREFLIGHT OK`; the target logged the clicks, not the app counter.

| Check                        | Observation                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Window-relative click        | Target at `L300 T250`; client `(100,100)` resolved to physical `(409,388)`; the target logged `MOUSE Left 100 100` exactly once.                                                                                                                                                                                                       |
| Moving target                | Target moved to `L500 T350` (physical). Preflight at `(609,488)` passed and the target logged client `(100,100)` again. The same stored offset followed the window.                                                                                                                                                                    |
| Relative macro playback      | A macro with a `window` MouseMove at `(100,100)` replayed; the target logged a click at client `(97,100)` on the first attempt immediately after moving the window. A repeat attempt after further window movement produced no target click and is not counted. Exact macro landing under rapid post-move playback remains unverified. |
| Five-click relative workflow | A Start → MouseClick (`window`, count 5) → End workflow completed in 48 ms; the target log gained exactly five clicks at client `(100,100)`.                                                                                                                                                                                           |
| Resize refusal               | After shrinking the target to `250×120`, a window point at `(350,180)` was refused with `The client point (350, 180) is outside the target's 232×73 client area.` No click reached the target (`MOUSE` count unchanged), state `error`, counters `0/0`.                                                                                |
| Legacy behavior              | Existing screen-mode tests, settings fixtures and schema-1 macro/workflow files still pass; missing mode fields deserialize to `screen`.                                                                                                                                                                                               |

The desktop was being used by other applications during this run. After the counted cases, a
follow-up macro was started even though a separate preflight for its planned point had failed; the
target moved during the case and the target log gained no click. That run is **not** counted as
acceptance evidence. Real-input work was stopped at that point. The accepted moving-window case had
already passed twice with valid preflights, and the five-click workflow completed under a valid
preflight.

Not run in this pass: mixed-DPI and multi-monitor matrices, target replacement/disappearance,
emergency-stop/cancellation while a window-relative hold is active, nested relative macro inside a
workflow, and a restart round-trip of a newly saved relative document. These remain documented
gaps rather than claimed passes.

## Still manual

- Nothing in the Phase 2A list requires a human at the keyboard, but the following remain
  Windows-only, single-machine observations: macOS and Linux behaviour, Wayland, elevated-window
  input, and any DPI scaling other than 125%.
- A forced kill (`taskkill /F`) still cannot release held keys; that is a documented limitation, not a test gap.

Test logs (`clicks.log`, `keys.log`, `keytarget.ready.json`, `*.out`, `*.err`, `tauri-dev.log`) are
generated artifacts and are ignored by git.

## Phase 4A.1: coordinate precision and preflight closure

Acceptance ran on the same Windows 11 host, 1920×1080 at 125%, one display. The controlled target
was `UDA Key Target (test)` HWND 7801174, pid 19332. `Preflight.ps1` now resolves and validates
client-relative points against the live `GetClientRect`/`ClientToScreen` origin, and `MoveTarget.ps1`
moves or resizes only that target with `SWP_NOACTIVATE`.

### Root cause and fix

The Phase 4A failure was a stale physical point, not DPI or rounding. Window mode resolved the stored
client point and moved the cursor; the later press only checked that the cursor was still _inside_
the target. If the window shifted between the move and the press, the press was accepted at the old
physical point and the target observed a different client point. The original 3 px event was not
instrumented, so its exact timing is inferred from the `97` observation and the subsequent exact
workflow; the class is reproducible deterministically.

The guarded mouse and macro devices now retain the last window-relative point. Every window press
re-resolves that point, moves the cursor if needed, verifies the cursor is at the resolved physical
point, and then rechecks foreground and point ownership immediately before the OS button call. A
pointer that cannot reach the point fails closed. Screen mode is unchanged. The unavoidable
Windows user-mode race between that final check and `SendInput` remains.

| Check                                            | Result                                                                                                                                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stationary relative macro (move, click, `E`)     | **Pass**: target logged one click at client `(100,100)`, then `E` down/up; backend `finished`, 5 sent.                                                                                                          |
| Target moved between macro move and press        | **Pass**: target client origin moved `(309,288)` → `(329,298)` during a 1.5 s event gap; target logged exactly one click at `(100,100)`, not the stale physical point.                                          |
| Resized target                                   | **Pass**: target resized to 380×230 (362×183 client); preflight at client `(100,100)` passed and the macro logged exactly `(100,100)`.                                                                          |
| Nested relative macro in workflow                | **Pass**: `Run Macro` completed in 41 ms; target logged one click at `(100,100)` and one `E` down/up.                                                                                                           |
| Cancellation during a held relative macro        | **Pass**: `H` up 5 ms after the stop request, backend `stopped` 12 ms after the request, no later input.                                                                                                        |
| Failed preflight sequencing                      | **Pass (negative)**: the failed `-ClientX/-ClickY` invocation exited the shell chain before the action; the gate unit tests also prove failed, stale, mismatched and reused preflights cannot invoke an action. |
| Relative recording                               | Not run in this pass.                                                                                                                                                                                           |
| Hotkey-started relative automation               | Not run in this pass.                                                                                                                                                                                           |
| Target disappearance, occlusion, foreground loss | Not run in this pass.                                                                                                                                                                                           |
| Emergency Stop during a relative hold            | Not run in this pass.                                                                                                                                                                                           |
| Restart persistence of relative documents        | Not run in this pass.                                                                                                                                                                                           |
| 30-scenario resource soak                        | Not run in this pass.                                                                                                                                                                                           |
| Mixed DPI / multi-monitor hardware               | Not run: only one display at 125% is available. Deterministic geometry tests cover negative origins and bounds.                                                                                                 |

The original in-memory JavaScript gate was retired in Phase 4A.3. The canonical ticket
implementation is now `AcceptanceTicket.ps1`; see the Phase 4A.3 section below.

Resolver sample: 2,000 window-point resolutions against the deterministic probe, median **0.90 µs**,
p95 **1.00 µs**, max **93.80 µs** on this host. This is resolver overhead only, not OS input latency.
The sample is an ignored Rust test run explicitly; no production safety check was removed.

Evidence: `.uda-test/phase4a1-*.out` and `.uda-test/phase4a1-keys.log` (untracked).

## Phase 4A.2: universal gate enforcement and blocked real acceptance

### Gap inventory

The MCP real-workflow path was gated, but the low-level PowerShell senders
(`SendClick.ps1`, `SendCombo.ps1`, `SendShortcut.ps1`, `HoldShortcut.ps1`,
`BarrierCancel.ps1`, `EmergencyAfterHold.ps1`) and `Activate.ps1` could inject input
without a ticket. The Phase 4A.1 Node drivers also called the app directly after their
own preflight rather than through the shared gate. This was a real enforcement gap.

### Enforcement change

`Invoke-GatedInput.ps1` is now the only supported entrypoint for those senders. It runs
`Preflight.ps1`, binds a 15-second one-use ticket to the scenario id, action, HWND/PID/title
and, for clicks, the client point, then invokes one allowlisted sender. The shared
`AcceptanceTicket.ps1` consumes the ticket before injection and rechecks the live target
process, identity, title and foreground ownership. Direct sender invocation exits 11.
Tickets outside `.uda-test/.tickets`, expired, missing, reused, action-mismatched or
target/coordinate-mismatched tickets are refused. Cleanup releases (`ReleaseKeys.ps1`)
remain available without a ticket because they only release held input.

### Real target result: Blocked

The approved target (PID 16444, HWND 1443786) was running on the disposable profile. An
unrelated **Roblox** window held the foreground throughout the attempted rerun, and the
target could not be raised. `Invoke-GatedInput.ps1 -Scenario smoke-click -Action click
-ClientX 100 -ClientY 100` refused during preflight with
`RAISE FAILED: target is not foreground`; it issued no ticket and sent no input. The target
log gained only focus metadata, no `MOUSE`/`DOWN`/`UP` events. The unrelated application was
not activated, closed or automated.

Consequently the Phase 4A.2 target-side matrix (recorder, hotkeys, disappearance/occlusion,
Emergency Stop, restart execution and the 30-scenario soak) is **Blocked — foreground owned
by an unrelated application**, not passed. It must be rerun when the approved target can
hold the foreground without touching that application. Automated checks remain valid.

Direct no-ticket refusal evidence: `SendClick.ps1` and `SendCombo.ps1` both exited 11 before
any target input. Invalid client point `(999,999)` failed preflight with no input.

## Phase 4A.3: unified authorization and positive-attempt status (historical; superseded by 4A.4)

### One boundary

`AcceptanceTicket.ps1` is the only ticket implementation. It mints a version-1 ticket bound to
scenario, allowlisted action, HWND, PID, process creation identity, title, optional window client
point, issue time and expiry. `Invoke-GatedInput.ps1` performs the existing preflight and mints the
ticket. Each sender rechecks the live target and foreground, validates the exact binding, then
atomically renames the ticket to a unique consumed name before calling an OS input API. The rename
is the one-use operation, so two concurrent consumers can produce only one winner. A `CANCELLED`
marker in `.uda-test/.tickets` blocks minting and consumption.

### Input-capable entrypoint inventory

| Entrypoint                                                        | Caller / role                        | Authorization                                                               | Bypass status                                                           |
| ----------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `Invoke-GatedInput.ps1`                                           | Canonical real-input entrypoint      | Runs preflight, mints ticket                                                | Authorized boundary                                                     |
| `SendClick.ps1`                                                   | Low-level mouse sender               | `Use-AcceptanceTicket` before native code                                   | Direct call exits 11                                                    |
| `SendCombo.ps1`, `SendShortcut.ps1`                               | Keyboard chord senders               | Ticket before native code                                                   | Direct call exits 11                                                    |
| `HoldShortcut.ps1`, `BarrierCancel.ps1`, `EmergencyAfterHold.ps1` | Hotkey/emergency helpers             | Ticket before target inspection and input                                   | Direct call exits 11                                                    |
| `Activate.ps1`                                                    | Window activation helper             | Ticket unless both `-NoClick` and `-NoAlt` are set                          | Read-only diagnostic path only; injected path exits 11 without a ticket |
| `EmergencyBurst.ps1`                                              | Legacy emergency soak                | Retired at source                                                           | Exits 11; cannot inject                                                 |
| `HeldKeyTest.ps1`                                                 | Legacy held-key orchestration        | Retired at source                                                           | Exits 11; cannot start or inject                                        |
| `ReleaseKeys.ps1`                                                 | Interrupted-run recovery             | Fixed key-up allowlist only                                                 | Deliberate recovery exception; sends no key down or pointer input       |
| `lib/gate.mjs`                                                    | Node adapter                         | Calls `Invoke-GatedInput.ps1` only                                          | No local ticket rules or injection                                      |
| `PositiveClick.ps1`                                               | Bounded positive procedure           | Refuses unless target is already foreground, then uses the canonical sender | No raise/launch on refusal                                              |
| 28 historical `scripts/*.js` drivers                              | Phase 3B/4A.1 evidence drivers       | Retired at their source                                                     | Throw before any app call; untracked 3D helper untouched                |
| MCP `real-branch-true`                                            | MCP compatibility scenario           | Retired before target access                                                | Returns a harness error, sends no input                                 |
| `acceptance.mjs`                                                  | Historical release runner            | Retired in 4A.5                                                             | Exits 25; no recorder or simulation path                                |
| `cdp.mjs`                                                         | Fixed test-only devtools diagnostics | Not a ticket boundary                                                       | No generic eval or input command; fixed `op` allowlist                  |
| `RaiseTarget.ps1`, `FocusAndMeasure.ps1`, `SnapWindow.ps1`        | Window management or screenshot      | No injected key/mouse events                                                | Not input senders                                                       |

`ForegroundStatus.ps1` is a separate read-only diagnostic. It reports the foreground HWND,
PID/process/title, whether the approved target exists, is visible/minimized, still matches its
process identity, is foreground, and whether the intended client point is in bounds. It never
activates, raises, moves or screenshots a window and prints no window contents.

### Automated authorization tests

`npm run test:auth` runs the canonical ticket tests, sender-refusal tests and the Node adapter
tests. The ticket suite covers creation, expiry, future issue time, one-use consumption, duplicate
consumption, scenario/action/HWND/PID/creation-time/title/coordinate binding, malformed tickets,
path escape, cancellation, interrupted-read cleanup and concurrent consumption. The sender suite
invokes all seven low-level senders with no ticket, plus malformed/outside tickets and the two
retired helpers; every case exits 11 without input.

### Positive click: Blocked

The required positive scenario is one left click at client `(100,100)`, verified by exactly one
target-side `MOUSE Left 100 100` line. On 2026-11-01 the approved target was not running and the
foreground was an unrelated **RobloxPlayerBeta** window (HWND 329986, PID 2420). No target or app
was launched, no window was raised, and `PositiveClick.ps1` exited 20 at the read-only diagnostic.
Evidence is in `evidence/phase4a3-positive-click.json` (untracked). The positive test is **Blocked**,
not passed. Do not select or activate the Roblox window as part of acceptance.

Safe recovery: close only the controlled test session; remove stale files under `.uda-test/.tickets`
or run the documented recovery release, bring the approved KeyTarget to the foreground yourself,
launch the debug app on a synthetic profile, then rerun `PositiveClick.ps1`. Never force focus or
inject into the unrelated foreground application.

### Negative-test incident and fail-closed repair

During test development, making `-Scenario` mandatory caused a PowerShell parameter-binding error
that was non-terminating. The senders continued past the gate: `SendCombo.ps1` and
`SendShortcut.ps1` injected three chord sequences into the unrelated Roblox foreground window
(`Ctrl+Alt+F2` twice and `Ctrl+Alt+Shift+Pause` once). No mouse click was sent; `SendClick.ps1`
refused at its own title check. All modifiers were verified up afterwards. The preserved log is
`evidence/phase4a3-negative-test-incident.log` (untracked).

This was a real harness safety defect and a violation of the no-unrelated-input rule. The repair
makes the scenario optional at PowerShell binding time, refuses a missing/invalid scenario inside
the function, sets `$ErrorActionPreference = 'Stop'` in every sender, and adds a negative-test
interlock after authorization but before any native input declaration. The interlock exits 23; it
can only refuse, never authorize. The corrected suite now passes without dispatching input.

## Phase 4A.4: fail-closed remediation and input isolation

### Incident and root cause

The Phase 4A.3 repair was not sufficient because authorization and native dispatch still lived in
the same sender scripts. A mandatory parameter's binding failure did not stop `SendCombo.ps1` or
`SendShortcut.ps1`; they injected three chords into the unrelated foreground Roblox window. The
full sequence, evidence path and architectural weakness are preserved in
[`INCIDENT.md`](INCIDENT.md). The original log remains unmodified at
`evidence/phase4a3-negative-test-incident.log`.

### Three-layer boundary

| Layer                            | Files                                                                       | Responsibility                                                                                                                              | Native input?              |
| -------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A — authorization                | `AcceptanceTicket.ps1`, `AcceptanceAuthorization.ps1`                       | Read-only target facts, scenario/action/payload validation, one-use ticket, typed result, cancellation and live foreground/point assessment | None                       |
| B — execution                    | `AcceptanceExecution.ps1`, `Invoke-GatedInput.ps1`                          | Require the complete result and consumed ticket, recheck target/cancellation, inject one adapter, record the outcome                        | None                       |
| C — testing / production adapter | `tests/MockInputAdapter.ps1` (tests), `NativeInputAdapter.ps1` (production) | Mock records hypothetical events; production is sourced only in the authorized execution block                                              | Mock none; production only |

`AcceptanceAuthorization.ps1` returns a `UDA.AcceptanceAuthorization` object with outcome, code,
reason, scenario, action, target identity, coordinate, payload, expiry, consumed state and a
dispatch-attempt flag. Missing or invalid scenario/action, malformed JSON, a missing ticket, a
target/coordinate mismatch, cancellation, expiry and exceptions all return refusal. Execution
validates the whole envelope and the consumed ticket before it even initializes an adapter. It has
no native declaration and no input-bearing cleanup path.

The seven former senders, `Activate.ps1`, `PositiveClick.ps1`, `EmergencyBurst.ps1` and
`HeldKeyTest.ps1` are now short terminal shims that contain no native code and exit 25. This removes
the Phase 4A.3 code shape rather than relying on a preference or a guard flag. `ReleaseKeys.ps1`
remains the one deliberate recovery exception: no parameters, fixed key-up only, no pointer or
shortcut payload.

### Mock-only tests

`tests/FailClosed.Tests.ps1` uses `tests/MockInputAdapter.ps1` and never imports
`NativeInputAdapter.ps1` or invokes `Invoke-GatedInput.ps1`. It covers complete authorization,
refusal, null/malformed/string results, unconsumed/expired/already-attempted results, cancellation,
target-verifier exceptions, changed process identity, missing adapter, a still-present ticket,
invalid payload, missing executor, terminating authorization exception, non-terminating error, and
the exact Phase 4A.3 mandatory-binding shape. Every refusal asserts zero mock events. A second
dispatch with the same authorization object is refused.

`static-safety.test.mjs` scans executable sources and enforces:

- native APIs only in `NativeInputAdapter.ps1` and the fixed `ReleaseKeys.ps1`;
- no test import of the adapter, production gate or native declarations;
- no native/payload code in Layers A or B;
- retirement shims have no native primitive;
- recovery has no parameters and only key-up calls;
- MCP has no real-input scenario or `workflow_run` call;
- the production gate contains one adapter construction inside the authorized execution block.

### Verified test counts (Phase 4A.4)

| Suite                      | Result                                           |
| -------------------------- | ------------------------------------------------ |
| Authorization              | 27 passed, 0 failed                              |
| Fail-closed mock           | 26 passed, 0 failed                              |
| Sender retirement          | 26 passed, 0 failed                              |
| Parser                     | 57 passed, 0 failed                              |
| Static safety + cdp policy | 14 passed, 0 failed                              |
| Node gate adapter          | 3 passed, 0 failed (run in the combined command) |

These are input-free counts. No test in this table can reach the production adapter.

### Live status

No positive click, hotkey, emergency-stop injection, target launch, activation, focus change or
live target manipulation was performed. Positive acceptance remains **Blocked** because no
explicitly isolated desktop/VM is available and an unrelated foreground application was present
in the last attempt. Use [`LIVE_ACCEPTANCE.md`](LIVE_ACCEPTANCE.md) only after review and explicit
authorization; it is not permission to run now.

## Phase 4A.5: independent audit and debug-transport lockdown

The audit found and repaired four concrete issues:

- `DriveApp.ps1` could invoke the application's Start/Stop buttons through UI Automation without
  an acceptance authorization. It is now a terminal retirement shim.
- `Invoke-GatedInput.ps1` treated an adapter exception (`Dispatched = true`, exit 14) as success.
  The entrypoint now succeeds only for a typed `DISPATCHED` result with exit code 0.
- Generic `cdp.mjs eval` remained a token-filtered expression interface. It is removed. The
  transport now exposes fixed read-only commands and a six-name `op` allowlist; the MCP uses those
  fixed operations for state, validation, simulation, stop and unlock.
- Ticket consumption accepted non-canonical files, and the authorization envelope accepted
  truthy non-boolean state fields. Only `ticket-<32 hex>.json` is now consumable; linked or
  non-canonical files are refused, and `Consumed`/`DispatchAttempted` must be real booleans.

`ReleaseKeys.ps1` is import-safe: dot-sourcing defines the fixed recovery function but sends
nothing. `SafetyCancelTest.ps1`, `SoakTest.ps1`, `3b1-soak.ps1`, `3b2-soak.ps1` and
`acceptance.mjs` are terminal historical shims. The static policy checks these retirements and
asserts that the CDP transport has no generic eval command. No live input was sent in 4A.5.

### Phase 4A.5 input-free counts

| Suite                      | Result               |
| -------------------------- | -------------------- |
| Parser                     | 57 passed, 0 failed  |
| Authorization              | 28 passed, 0 failed  |
| Fail-closed mock           | 35 passed, 0 failed  |
| Sender retirement          | 26 passed, 0 failed  |
| Static safety + CDP policy | 18 passed, 0 failed  |
| Node gate adapter          | 3 passed, 0 failed   |
| Frontend                   | 153 passed, 0 failed |
| MCP                        | 39 passed, 0 failed  |

These are input-free counts. Positive acceptance remains **Blocked**; see
[`LIVE_ACCEPTANCE.md`](LIVE_ACCEPTANCE.md).

## Phase 4A.5-F: native dispatch retirement

The Phase 4A.5-R review identified two high-severity native-dispatch defects and several medium and
low issues. The remediation chose Option C: remove the PowerShell native adapter rather than keep a
second input engine.

- `NativeInputAdapter.ps1`, `Invoke-GatedInput.ps1`, the Node adapter and their tests are deleted.
  No supported script can dispatch PowerShell-native input. The fixed key-up `ReleaseKeys.ps1`
  remains recovery-only and is not called by tests.
- `AcceptanceExecution.ps1` is retained only as an input-free mock contract. It requires typed
  `Ok`, action and delivered-count fields from the mock; rejects null, false, wrong-action and
  incomplete results; and distinguishes attempted dispatch from adapter success. A pre-adapter
  exception is not reported as an attempt.
- Authorization scalar fields are explicitly typed; arrays are rejected. Combination payloads are
  limited to the acceptance allowlist, so `Win+L`, `Alt+F4`, `Ctrl+Esc`, `Alt+Tab` and `Win+R` are
  refused without execution.
- MCP evidence retrieval is session-scoped. Screenshot output is confined to `evidence/` with
  traversal, symlink and overwrite checks. Evidence writes use exclusive, unpredictable temporary
  files, same-directory storage, atomic rename and failure cleanup.
- `Preflight.ps1`, `RaiseTarget.ps1`, `FocusAfterHold.ps1`, `RestoreTarget.ps1` and
  `MoveTarget.ps1` are excluded from supported live acceptance. They may change focus or geometry
  and are historical diagnostics only.

This phase did not implement or run a live Rust-path acceptance flow. The proposed future design
and its exclusions are in [`LIVE_ACCEPTANCE.md`](LIVE_ACCEPTANCE.md). No live input was sent, and
Phase 4A is not signed off.

### Phase 4A.5-F input-free counts

| Suite                      | Result                                                            |
| -------------------------- | ----------------------------------------------------------------- |
| Parser                     | 55 passed, 0 failed                                               |
| Authorization              | 28 passed, 0 failed                                               |
| Fail-closed mock           | 52 passed, 0 failed                                               |
| Sender retirement          | 26 passed, 0 failed                                               |
| Static safety + CDP policy | 19 passed, 0 failed                                               |
| Frontend                   | 153 passed, 0 failed                                              |
| MCP                        | 41 passed, 0 failed                                               |
| Rust                       | 301 passed, 0 failed; 1 latency ignored; 5 OS-input smoke ignored |

## Phase 4A.6A fake-device acceptance (input-free)

| Check                      | Result                                                            |
| -------------------------- | ----------------------------------------------------------------- |
| Acceptance harness (Rust)  | 27 passed, 0 failed                                               |
| Rust full                  | 328 passed, 0 failed; 1 latency ignored; 5 OS-input smoke ignored |
| Frontend                   | 153 passed, 0 failed                                              |
| Static safety + CDP policy | 19 passed, 0 failed                                               |
| MCP                        | 41 passed, 0 failed                                               |
| Auth (PowerShell)          | 52 fail-closed + parser/authorization/retirement suites pass      |

The harness uses a fake device and synthetic probes. It never sends real keyboard or mouse input,
and real OS delivery is **NOT TESTED**. The `os_input_smoke` tests were not run.
