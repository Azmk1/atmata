# Third-party licenses

Direct dependencies at the versions in the lockfiles. Run `npx license-checker` or `cargo license` for the complete transitive list.

| Package                                             | Version | License           | Use                    |
| --------------------------------------------------- | ------- | ----------------- | ---------------------- |
| tauri, tauri-build                                  | 2.x     | MIT OR Apache-2.0 | App framework          |
| tauri-plugin-global-shortcut                        | 2.x     | MIT OR Apache-2.0 | Emergency-stop hotkey  |
| enigo                                               | 0.6.1   | MIT               | Mouse input simulation |
| serde, serde_json                                   | 1.x     | MIT OR Apache-2.0 | Settings serialisation |
| thiserror                                           | 2.x     | MIT OR Apache-2.0 | Error types            |
| @tauri-apps/api, @tauri-apps/plugin-global-shortcut | 2.x     | MIT OR Apache-2.0 | Frontend bridge        |
| react, react-dom                                    | 19.x    | MIT               | UI                     |
| lucide-react                                        | 1.x     | ISC               | Icons                  |
| tailwindcss, @tailwindcss/vite                      | 4.x     | MIT               | Styling                |
| vite, vitest, @testing-library/react                | current | MIT               | Build and tests        |

No Electron, Python runtime or cloud SDK is used.
