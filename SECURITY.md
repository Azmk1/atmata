# Security

## What the app does

Universal Desktop Automation sends synthetic mouse and keyboard input to the currently focused window on the user's own machine, and registers three global shortcuts (emergency stop plus two toggles). That is its entire external effect.

## What it does not do

- **No network access.** There is no HTTP client, no updater, no analytics and no telemetry. The production build's CSP is `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src ipc: http://ipc.localhost`, which blocks remote fetches from the webview.
- **No accounts, no cloud, no AI features.**
- **No scripting.** There is no embedded interpreter, and no automation file is executed. Future macro or workflow files are data only.
- **No process injection, no hooks, no anti-cheat bypasses.** Input is plain `SendInput` (Windows), CoreGraphics (macOS) or XTest (X11). The app does not read other processes' memory or inject code.
- **No background-window targeting.** Input goes where the OS sends it: the focused window.

## Local data

- Settings live in one JSON file in the app config directory (`dev.uda.desktop/settings.json`): tool defaults, hotkey text, reduced-motion preference. Nothing else is stored.
- Files are written atomically (temp file then rename), and a corrupt file is replaced by defaults rather than blocking startup.
- No logs are written in production, and no keystrokes or click positions are recorded. The only counters are counts of accepted actions during a run, held in memory.

## Privileges and scope of input

- The app runs with the privileges of the user who starts it. Input is subject to UIPI, so it cannot reach elevated windows from a normal-privilege process.
- The app can only affect the machine it runs on, and only while the user has started a run or pressed a hotkey.
- The emergency stop stops both automations, releases any key or button the engine still owns, and is registered before the toggle hotkeys. A rejected shortcut change leaves the previous working set registered.

## Guard rails

- **One input owner.** A shared lease prevents the Auto Clicker and Key Presser from sending input at the same time, which avoids interleaved, unpredictable input.
- **Explicit key ownership.** Every key the engine presses is released exactly once, in reverse order, on completion, cancellation, emergency stop, error and normal application exit. A forced kill cannot be handled; see README limitations.
- **Validation on both sides.** Limits (interval, hold, delay, repeat count, coordinate integers) are enforced in the UI and again in Rust, because the frontend is not trusted.
- **Bounded hotkey grammar.** Shortcut text is parsed against a small explicit key list, so a settings file cannot register arbitrary keys.

## Test-only surfaces

The desktop acceptance harness (`.uda-test/`) launches the app with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` so it can drive the webview over the devtools protocol. That flag is set only by the harness when starting `tauri dev`; a normal `npm run dev` or a packaged build never enables a debugging port. Do not distribute a build launched with that variable, since any local process could then drive the UI.

The harness sends real synthetic input to its own test windows. Never point it at other applications, games or windows containing sensitive data.

## Reporting

This is a local-only utility with no server component. If you find a security issue, open an issue describing the impact and reproduction steps without including personal data.
