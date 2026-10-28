# Desktop acceptance harness

Local, controlled tests for the real desktop app. Everything here sends input only to its own
test windows, positioned by the scripts themselves. Never point it at another application.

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

| File               | Purpose                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dpi.ps1`          | Opts the calling script into physical screen coordinates (shared helper).                                                                                            |
| `Diag.ps1`         | Prints the foreground window and window rects, for focus diagnosis.                                                                                                  |
| `Activate.ps1`     | Brings a named window to the foreground and verifies it with `GetForegroundWindow`.                                                                                  |
| `KeyTarget.ps1`    | WinForms window that logs every key-down/key-up with modifiers and timestamps.                                                                                       |
| `ClickTarget.ps1`  | WinForms window that logs every mouse click with the button and client point.                                                                                        |
| `KeyState.ps1`     | Reports whether keys are currently held down at the OS level.                                                                                                        |
| `ReleaseKeys.ps1`  | Releases leftover modifiers after an intentional hard kill.                                                                                                          |
| `SendClick.ps1`    | Sends a real click at physical coordinates.                                                                                                                          |
| `SendCombo.ps1`    | Sends a real modifier+key combination (used for global hotkeys).                                                                                                     |     | `cdp.mjs` | Devtools driver: `ready`, `nav`, `click`, `set`, `setLabel`, `text`, `state`, `soak`. |
| `App.ps1`          | UI Automation helper (`dump`, `ids`, `state`). Kept for inspecting the accessibility tree; not used for the main runs, because WebView2 drops that tree mid-session. |
| `SendShortcut.ps1` | Sends the default emergency-stop combination.                                                                                                                        |
| `SnapWindow.ps1`   | Saves a PNG of the app window.                                                                                                                                       |

Run the driver as `node cdp.mjs <command> ...` from this directory. Wrap calls with `timeout`
so a wedged webview can never hang a test run.## Procedure

1. Start the app with the devtools port (see above) and wait for `node cdp.mjs ready`.
2. Start the test window you need at physical `(380,350)`; put test points inside it.
3. For keyboard cases, activate the test window and confirm `ACTIVATED=TRUE` before starting a run.
4. Drive the app with `cdp.mjs`, then compare the target's log with the configured values.
5. Check `KeyState.ps1` after every stop or emergency stop: nothing may be left down.

## What can send input, and where it can go

These scripts inject real input, so each one is bounded to a destination it can prove:

| Script                              | Sends                                                                     | Bound                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SendClick.ps1`                     | a click at given coordinates                                              | refuses unless the top-level window **under the point** is titled `UDA … Target (test)` (exit 6 otherwise). Verified: it refused a point over an unrelated application |
| `Activate.ps1`                      | a click only on the target's own centre, then an ALT tap as a last resort | the point is computed from the target's own rectangle, and the target is selected by explicit HWND or a unique title match                                             |
| `SendCombo.ps1`, `SendShortcut.ps1` | a modifier+key combination                                                | goes to whatever holds the foreground, so it is only used with a UDA test target focused; this is inherent to testing global hotkeys                                   |
| `cdp.mjs`                           | nothing to the OS                                                         | drives the app's webview over the devtools protocol; every request and wait is deadline-bounded                                                                        |
| `KeyTarget.ps1`, `ClickTarget.ps1`  | nothing                                                                   | only record what arrives; they never inject input                                                                                                                      |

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

## Still manual

- Nothing in the Phase 2A list requires a human at the keyboard, but the following remain
  Windows-only, single-machine observations: macOS and Linux behaviour, Wayland, elevated-window
  input, and any DPI scaling other than 125%.
- A forced kill (`taskkill /F`) still cannot release held keys; that is a documented limitation, not a test gap.

Test logs (`clicks.log`, `keys.log`, `keytarget.ready.json`, `*.out`, `*.err`, `tauri-dev.log`) are
generated artifacts and are ignored by git.
