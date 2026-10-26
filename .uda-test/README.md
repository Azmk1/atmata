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
so a wedged webview can never hang a test run.

## Procedure

1. Start the app with the devtools port (see above) and wait for `node cdp.mjs ready`.
2. Start the test window you need at physical `(380,350)`; put test points inside it.
3. For keyboard cases, activate the test window and confirm `ACTIVATED=TRUE` before starting a run.
4. Drive the app with `cdp.mjs`, then compare the target's log with the configured values.
5. Check `KeyState.ps1` after every stop or emergency stop: nothing may be left down.

## Observed results (Windows 11, 1920x1080 at 125%, commit before this run)

| Check                                                                 | Observation                                                                                              |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Single key `E`, 3 presses, 300 ms interval, 50 ms hold                | 3 DOWN/UP pairs; holds 51/50/52 ms; press period 352/351 ms (hold + interval)                            |
| Modifiers `Ctrl+Shift+H`, 200 ms hold                                 | Ctrl, Shift, H down; H, Shift, Ctrl up; hold 195 ms; no stuck keys                                       |
| Start delay 2000 ms                                                   | First key-down 2170 ms after the Start click                                                             |
| Continuous mode + Stop                                                | Running, then Stopped after the click; events stop; last event is a key-up                               |
| Emergency stop during a 3000 ms hold, other window focused            | Held keys released at 1.93 s (Stop), reverse order, OS key state clear                                   |
| Emergency stop via hotkey while app unfocused                         | Stops both automations; hotkey keys themselves reach the target window                                   |
| Close app during a hold                                               | _Defect found:_ Ctrl/Shift/K stayed down. Fixed in this change set; re-tested: released in reverse order |
| Lease conflict, both directions                                       | Second tool refuses to start and names the holder; first stays healthy; lease reusable after stop        |
| Dashboard emergency stop                                              | Stops both automations, indicator returns to Ready                                                       |
| Hotkeys `Ctrl+Alt+F1` / `Ctrl+Alt+F2`                                 | Toggle the tools while another window has focus                                                          |
| Duplicate hotkey                                                      | Rejected with the duplicate named; nothing persisted; existing hotkeys still work                        |
| Reserved hotkey (`Ctrl+Alt+Delete`)                                   | Rejected with an OS message; previous emergency stop still works                                         |
| Changed hotkey (`Ctrl+Alt+F3`)                                        | Registered, persisted and functional                                                                     |
| Settings restart                                                      | AC interval 321 and KP `Shift+J`/456 ms survived a full app restart                                      |
| 100+ Auto Clicker start/stop cycles                                   | 106 real cycles; thread count 8 before and after; no clicks after the last stop                          |
| Real-OS click suite (`cargo test --test os_input_smoke -- --ignored`) | 5/5 pass: left, right, middle, current-cursor, delay, continuous stop (9.6 ms latency)                   |

Test logs (`clicks.log`, `keys.log`, `keytarget.ready.json`, `*.out`, `*.err`, `tauri-dev.log`) are
generated artifacts and are ignored by git.
