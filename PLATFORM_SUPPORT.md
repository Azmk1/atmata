# Platform support

Status legend: **Tested** = run on real hardware by the maintainer; **Compiles** = built in CI or locally but not exercised; **Unverified** = not built or run.

| Capability                             | Windows 10/11                            | macOS      | Linux X11  | Linux Wayland                                              |
| -------------------------------------- | ---------------------------------------- | ---------- | ---------- | ---------------------------------------------------------- |
| App builds (`cargo test`, `tauri dev`) | Tested (dev machine)                     | Unverified | Unverified | Unverified                                                 |
| Mouse click via enigo                  | Unverified end-to-end                    | Unverified | Unverified | Not supported                                              |
| Emergency-stop shortcut registration   | Tested (Ctrl+Alt+Shift+Pause registered) | Unverified | Unverified | Not supported (global shortcuts are compositor-controlled) |
| Settings persistence                   | Unit-tested (file I/O)                   | Unverified | Unverified | Unverified                                                 |

## Windows

- Input uses `SendInput` through enigo. Input goes to the foreground window and is subject to UIPI: clicks cannot reach elevated (administrator) windows from a normal-privilege process.
- `Ctrl+Shift+Escape` is reserved by Windows (Task Manager) and cannot be registered; the default is `Ctrl+Alt+Shift+Pause`.
- Other programs may own shortcuts such as `Ctrl+Alt+F12` (Intel graphics). Registration failures are reported in Settings and the console.

## macOS

- Sending mouse events requires **Accessibility** permission. Without it, clicks are silently ignored by macOS. Grant it under System Settings → Privacy & Security → Accessibility for the app, then restart it.
- Not yet verified on macOS hardware. Code is shared Rust; this does not imply tested.

## Linux

- **X11:** enigo uses XTest. Expected to work for mouse input; global shortcuts depend on the desktop environment.
- **Wayland:** there is no general, permission-free way for an unprivileged app to inject pointer input or grab global shortcuts. This phase does not attempt workarounds (uinput, compositor-specific tricks). Use an X11 session, or XWayland-compatible apps are not supported as a target.
- Tauri on Linux needs WebKitGTK 4.1.

## What "tested" means here

Shared Rust and TypeScript code compiles everywhere it is built, but that does not mean a platform is tested. Only the rows marked Tested above were exercised on hardware.
