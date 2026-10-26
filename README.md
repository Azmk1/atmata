# Universal Desktop Automation

A free, open-source, lightweight desktop automation utility for Windows, macOS and Linux. Built with Tauri 2 (Rust backend) and React + TypeScript. No Electron, no account, no telemetry, no cloud, no AI features.

## Status: Phase 1

| Area                                                   | State                                                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Dashboard                                              | Working (live clicker status, no fabricated history)                                                                     |
| Auto Clicker                                           | Working (left/right/middle, interval, fixed count or continuous, start delay, current or fixed position, emergency stop) |
| Settings                                               | Working (emergency-stop shortcut, reduced motion, saved locally)                                                         |
| Safety Center                                          | Informational                                                                                                            |
| Key Presser, Macro Recorder, Workflows, My Automations | Placeholder: "Coming in a future phase"                                                                                  |

See [ROADMAP.md](ROADMAP.md) for what comes next, [ARCHITECTURE.md](ARCHITECTURE.md) for the code layout, and [PLATFORM_SUPPORT.md](PLATFORM_SUPPORT.md) for per-OS behaviour.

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

## Using the Auto Clicker

1. Open **Auto Clicker** and choose the button, interval and repeat mode.
2. Press **Start**. Clicks go to whatever window has focus.
3. Press **Stop**, or the emergency-stop shortcut (default `Ctrl+Alt+Shift+Pause`, changeable in Settings), to halt immediately.

Intervals below 10 ms are rejected. Settings are stored in the app config folder as `settings.json`.

## Limitations

- Input is sent to the focused window only. Background-window input is not implemented.
- Wayland (Linux) is not supported for input; see PLATFORM_SUPPORT.md.
- This tool does not avoid detection and does not protect against bans. Automating input in games or online services may violate their rules.

## License

MIT. Third-party licenses are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
