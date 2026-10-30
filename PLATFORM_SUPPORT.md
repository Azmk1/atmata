# Platform support

Status legend: **Tested** = exercised on real hardware with real OS input; **Compiles** = built locally or in CI but not exercised; **Unverified** = not built or run.

| Capability                                                | Windows 10/11                                   | macOS                              | Linux X11       | Linux Wayland                                              |
| --------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- | --------------- | ---------------------------------------------------------- |
| App builds and launches                                   | Tested (debug and release)                      | Unverified                         | Unverified      | Unverified                                                 |
| Installer: install, Start Menu, upgrade, uninstall        | Tested (NSIS, per user, unsigned)               | No installer in this phase         | No installer    | No installer                                               |
| Mouse click (left/right/middle, fixed + cursor)           | Tested (real clicks recorded by a test window)  | Unverified                         | Unverified      | Not supported                                              |
| Keyboard press (key and modifier combinations)            | Tested (real key events recorded)               | Unverified                         | Unverified      | Not supported                                              |
| Key release on stop / emergency stop / app exit           | Tested (OS key state checked afterwards)        | Unverified                         | Unverified      | Not supported                                              |
| Global hotkeys (emergency stop, toggles, record/playback) | Tested (while another window had focus)         | Unverified                         | Unverified      | Not supported (global shortcuts are compositor-controlled) |
| Hotkey-release barrier (wait for chord keys to come up)   | Tested (target-side key log)                    | Unverified (no physical-key probe) | Unverified      | Unverified                                                 |
| Optional target-window lock                               | Tested (identity, foreground, point ownership)  | Not implemented in this phase      | Not implemented | Not implemented                                            |
| Settings persistence and migration                        | Tested (survives restart; file round-trip)      | Unverified                         | Unverified      | Unverified                                                 |
| Macro recording (mouse + keyboard)                        | Tested (low-level hooks; see limitations)       | Not implemented in this phase      | Not implemented | Not implemented                                            |
| Macro editing, storage, import/export                     | Tested                                          | Unverified (platform-neutral code) | Unverified      | Unverified                                                 |
| Macro playback (mouse + keyboard, pause/stop)             | Tested (real input recorded by a test window)   | Unverified                         | Unverified      | Not supported                                              |
| Workflow builder (canvas, library, templates, undo/redo)  | Tested                                          | Unverified (platform-neutral code) | Unverified      | Unverified                                                 |
| Workflow execution (clicks, keys, delays, macros)         | Tested (linear and graph, real input)           | Unverified                         | Unverified      | Not supported                                              |
| Workflow variables, conditions and loops                  | Tested (real Windows input)                     | Unverified (platform-neutral code) | Unverified      | Unverified (input nodes need X11 support)                  |
| Workflow dry run / simulation                             | Tested (no target-side input; same Rust engine) | Unverified (platform-neutral code) | Unverified      | Unverified (no input is sent)                              |

## Windows

- **Packaging.** The release build is a single executable plus an NSIS installer. Install is per user, under `%LOCALAPPDATA%\Universal Desktop Automation`, with no elevation; settings and macros live in `%APPDATA%\dev.uda.desktop`, outside the install folder, so installing a newer build over an old one keeps them. Uninstalling removes the program and shortcut but leaves that data folder in place. The installer is **unsigned**. If WebView2 is absent, the installer downloads Microsoft's bootstrapper, so that install needs internet access; Windows 11 and current Windows 10 already include WebView2.
- Verified on Windows 11 (build 26100), 1920×1080 at 125% scaling, with WebView2 already installed: the release executable starts with no console window and no development server, loads its embedded frontend from `http://tauri.localhost/`, and renders at the configured 1120×740 logical size (1400×925 physical). Cold launch to a visible window was 371 ms.
- Input uses `SendInput` through enigo. Input goes to the foreground window and is subject to UIPI: input cannot reach elevated (administrator) windows from a normal-privilege process.
- **Physical coordinates.** The app is a DPI-aware process, so `x`/`y` in fixed-position mode are **physical** screen pixels. At 125% scaling a physical point of `(400,400)` is reported as `(320,320)` by DPI-unaware tools. Verified on a 1920×1080 display at 125%: the app's `(400,400)` click landed exactly at the physical point, while DPI-unaware helpers needed the physical value to agree. Negative coordinates and points on secondary monitors are accepted when inside the locked target; they are never clamped.
- **Target lock.** Windows-only. The picker lists visible top-level windows owned by other processes, excluding shell, IME and hidden helper windows. The lock captures HWND, owning PID and process creation time, and checks those plus foreground ownership before each press; a click point must also be inside the window rect and owned by the target via `WindowFromPoint`. The lock is session-only because handles are reusable and is never restored after a restart. It never raises or focuses a window. A focus change between the last check and the `SendInput` call remains a race that no user-mode check can close.
- **Shortcut-release barrier.** Every shortcut-started automation carries its virtual keys (including both left/right modifier codes) and waits on `GetAsyncKeyState` until they have been up for 15 ms, bounded at 1.2 s. Stop and Emergency Stop cancel the wait. This is what prevents the first `E` of a hotkey-started Key Presser from arriving as `Ctrl+Alt+E`. Manual button starts skip the wait.
- Hotkeys use `RegisterHotKey` semantics through `tauri-plugin-global-shortcut`. Reserved combinations cannot be registered: `Alt+Tab`, `Ctrl+Alt+Delete` and `Ctrl+Shift+Escape` are handled by Windows, and other software may own combinations such as `Ctrl+Alt+F12` (Intel graphics). A rejected registration is reported in Settings and the previous set stays active.
- A forced kill (`taskkill /F`, Task Manager "End task") or a crash cannot release keys the app is holding. Normal window close, Stop and the emergency-stop hotkey all release them (verified).
- Timer granularity for sleeps is about 1–15 ms; interval and hold accuracy measured within a few milliseconds of the configured value (holds of a configured 50 ms were recorded as 50–51 ms, and a configured 200 ms hold as 194–195 ms including the target's message-queue delay).
- The **first** injected action of a process can be late, because Windows initialises the input path on first use: one measured run produced a 248 ms hold where 50 ms was configured, while every later action in that session was within 1 ms. After the app has sent one action, subsequent holds and intervals meet their configured values.
- Keyboard input is subject to UIPI like mouse input, so keys cannot reach an elevated window from a normal-privilege process.
- **Macro recording** uses `WH_KEYBOARD_LL` and `WH_MOUSE_LL` low-level hooks on a dedicated message-pumping thread. Events flagged as injected are ignored, so playback cannot record itself. A hook cannot block or suppress input: every event is passed on with `CallNextHookEx`.
- Hooks are global. Another application that installs a hook can see the same events; that is a property of Windows, not of this app. If Windows refuses the hook (some security software blocks low-level hooks), recording fails with a clear message and nothing is captured.
- Keys are recorded as canonical names, not characters. Left and right variants of Ctrl/Alt/Shift collapse to one name, keys outside the supported list (media keys, layout-specific keys, AltGr characters) are not recorded, and replay presses the named physical key, so a different keyboard layout produces layout-appropriate output rather than the recorded character.
- Mouse-move events are sampled: a move is kept when it travels at least 3 physical pixels or after 30 ms without one. Holds and clicks are always recorded.
- A key auto-repeat is recorded as one press, not as repeated presses.
- **Workflows** run on one worker thread and compose the same input paths. Click coordinates are physical; keyboard and mouse input go to the focused window, and Key Press nodes are subject to UIPI like every other key press. Variables, conditions and loop control are platform-neutral data handled by the same engine on every OS; only the click and key nodes reach platform code. A Run Macro node inherits the workflow's target policy, so a nested macro cannot bypass the lock. Pause is honoured at node boundaries; a Key Press hold finishes before pausing. Delay nodes are scheduled in 10 ms slices and recheck the target, so timing is best-effort rather than real-time. Running a workflow holds the input lease, which refuses the other tools (and vice versa).
- **Dry run** uses the same plan and cursor interpreter but never creates an input device, takes the lease, or runs the target preflight. Mouse/key nodes and Run Macro are simulated; Delay advances a simulated clock. It is a graph-logic check, not a test of another application's reactions. The production execution limit remains one hour; deterministic tests use the simulated clock instead of sleeping. Only the Windows build was exercised.

## macOS

- Sending mouse and keyboard events requires **Accessibility** permission. Without it, events are silently ignored by macOS. Grant it under System Settings → Privacy & Security → Accessibility for the app, then restart it.
- Global shortcuts on macOS may require the same permission and may be intercepted by system shortcuts.
- Not verified on macOS hardware. Code is shared Rust; this does not imply tested. The target-window lock is not implemented: the window picker is empty and locking is refused, because there is no equivalent Windows HWND/process-creation probe.

## Linux

- **X11:** enigo uses XTest for both pointer and keyboard input. Global shortcuts depend on the desktop environment and window manager (X grabs are global, but the desktop may already own a combination).
- **Wayland:** there is no general, permission-free way for an unprivileged app to inject input or grab global shortcuts. This phase does not attempt workarounds (uinput, compositor-specific portals). Use an X11 session; XWayland clients are not a supported target.
- Coordinate scaling on X11 is unverified: HiDPI scaling may make physical and logical coordinates differ, and the app has no coordinate picker yet.
- The target-window lock and shortcut-release barrier are not implemented on Linux. The picker is empty and locking is refused; global shortcuts remain compositor-dependent.
- Tauri on Linux needs WebKitGTK 4.1.

## Keyboard layout

The Key Presser maps `A`–`Z`, `0`–`9` and named keys to virtual keys, then the OS applies the active layout. A combination such as `Ctrl+Shift+E` therefore presses the physical key that produces `E` in the current layout; it is not layout-independent. AltGr-produced characters are not supported.

## What "tested" means here

Shared Rust and TypeScript code compiles everywhere it is built, but that does not mean a platform is tested. Only the Windows rows marked Tested were exercised on hardware; see [.uda-test/README.md](.uda-test/README.md) for the observations.
