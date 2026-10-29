# Third-party licenses

Direct dependencies at the versions in the lockfiles. Run `npx license-checker` or `cargo license` for the complete transitive list.

| Package                                             | Version | License           | Use                    |
| --------------------------------------------------- | ------- | ----------------- | ---------------------- |
| tauri, tauri-build                                  | 2.x     | MIT OR Apache-2.0 | App framework          |
| tauri-plugin-global-shortcut                        | 2.x     | MIT OR Apache-2.0 | Global hotkeys         |
| enigo                                               | 0.6.1   | MIT               | Mouse and key input    |
| serde, serde_json                                   | 1.x     | MIT OR Apache-2.0 | Settings serialisation |
| thiserror                                           | 2.x     | MIT OR Apache-2.0 | Error types            |
| @tauri-apps/api, @tauri-apps/plugin-global-shortcut | 2.x     | MIT OR Apache-2.0 | Frontend bridge        |
| react, react-dom                                    | 19.x    | MIT               | UI                     |
| lucide-react                                        | 1.x     | ISC               | Icons                  |
| @xyflow/react                                       | 12.x    | MIT               | Workflow canvas        |
| tailwindcss, @tailwindcss/vite                      | 4.x     | MIT               | Styling                |
| vite, vitest, @testing-library/react                | current | MIT               | Build and tests        |

No Electron, Python runtime or cloud SDK is used. No dependency was added for Phase 2A: the acceptance harness uses plain PowerShell, Windows APIs and Node's built-in WebSocket, with no npm package. Phase 3A added `@xyflow/react` for the workflow canvas; it is the only dependency added in that phase.
