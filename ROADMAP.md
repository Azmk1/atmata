# Roadmap

## Phase 1 (done, Windows-accepted)

- Tauri 2 shell with the eight-section navigation
- Auto Clicker: button, interval, fixed or continuous repeat, start delay, current or fixed position
- Global emergency-stop shortcut and Start/Stop controls
- Settings persistence (JSON in the app config folder)

## Phase 2A (done, Windows-accepted)

- Key Presser: single keys and modifier combinations, hold duration, interval, start delay, fixed count or continuous
- Explicit keyboard ownership: every held key released in reverse order on completion, stop, emergency stop, error and app exit
- Shared input lease so the Auto Clicker and Key Presser cannot send input at the same time
- Hotkey system: emergency stop plus toggle hotkeys for both tools, validated, conflict-checked, persisted
- Unified lifecycle states and a shared status hook for both tools
- Versioned settings schema (2) with migration from Phase 1
- Dashboard shows real status for both tools, an active indicator and an emergency-stop control

Acceptance evidence for Phase 2A is recorded in [.uda-test/README.md](.uda-test/README.md). Both tools and the hotkey system were exercised against the real desktop app with real OS input; see that file for what was and was not verified.

## Phase 2B (done, Windows-accepted)

- Macro Recorder: real Windows mouse and keyboard capture with per-event timing, a visible recording indicator and a keyboard toggle for mouse-only recordings
- Editable timeline: change delays, delete, reorder and insert events, with validation that refuses to replay an unbalanced key or button sequence
- Playback engine: speed scaling, fixed repeats, start delay, pause/resume, Stop and emergency stop, through the same input lease as the other tools
- Local macro library: atomic versioned JSON files, plus validated import and export with size and event-count limits
- Recording and playback hotkeys, persisted with the existing settings schema (3)
- No Lua scripting, no full workflow editor and no updater yet

Acceptance evidence for Phase 2B is recorded in [.uda-test/README.md](.uda-test/README.md). Recording of synthetic input for the harness requires the documented `UDA_TEST_RECORD_INJECTED=1` launch flag; nothing else about capture changes.

Known limits after 2B: recording is Windows-only, a macro records one key per event (chords are separate down/up events), Windows input timing is not hard real-time, and sensitive-field detection is best-effort (documented in [SECURITY.md](SECURITY.md)).

## Phase 2C (done, Windows-accepted)

- Standalone release build and a per-user NSIS installer, with product name, publisher, version, copyright and icon in the binary metadata
- Release-mode acceptance: the installed app was driven through all three automation tools, the hotkey system, macro recording/editing/replay, import/export, lease conflicts and graceful shutdown, against controlled test windows
- Installer safety checks: silent install, Start Menu shortcut, upgrade over the previous version, uninstall leaving user data intact, reinstall finding it again
- Release measurements: cold launch, idle memory and CPU, executable and installer size, plus a 120-cycle Auto Clicker soak
- One defect found and fixed: pages opened at the previous page's scroll offset
- Both bundles are **unsigned**; no signing certificate is available in this project

Release evidence, including what was not verified, is in [.uda-test/README.md](.uda-test/README.md).

Known limits after 2C: unsigned installer, no auto-update, Windows-only release, and the UI was reviewed at three viewport sizes on one display scale.

## Phase 3A (done, Windows-accepted)

- Versioned workflow schema: typed nodes, explicit edges, stable ids, presentation stored separately
- Supported nodes: Start, Mouse Click, Key Press, Delay, Run Macro (saved macro by id), End
- Linear execution engine composing the existing mouse, keyboard and macro engines, one worker thread, the shared input lease for the whole run
- Strict validation before a run: one Start and one End, a single connected path, no branches, merges, loops or disconnected nodes, resolved macros, bounded values
- Visual builder with React Flow: pan, zoom, drag, connect, palette, inspector, delete, fit view, local library (save, open, rename, duplicate, delete, import, export), unsaved indicator
- Run status with current-node highlighting, pause at node boundaries, stop, emergency stop, bounded shutdown
- Dashboard workflow card; recording, playback and the other tools are refused while a workflow owns input
- Phase 2C usability fixes: Record disabled during playback with an explanation, retained recorder time labelled as the previous recording, same-named saved macros distinguished by id and date

Acceptance evidence for Phase 3A is recorded in [.uda-test/README.md](.uda-test/README.md).

Known limits after 3A: linear execution only, fixed click coordinates (no foreground-window guard), pause at node boundaries rather than mid-hold, and no variables, conditions, loops or triggers.

## Phase 3A.1 (done, Windows-accepted)

- Global Start, Stop and Toggle actions for the Auto Clicker, Key Presser, macro playback and the Workflow Runner
- Same actions routed through the existing controllers and the shared input lease; no second engine, no UI-click simulation
- Settings schema 4: optional Start/Stop bindings, all Toggle bindings, preserved recording and emergency-stop bindings, migration from earlier files
- Keyboard capture control with conflict and invalid-combination feedback; defaults for new Start/Stop actions are deliberately unassigned
- Selected saved macro and workflow by stable id, validated before every run; missing selections are named errors and never fall back
- Settings grouping by tool, shortcut hints on the tool pages, Dashboard state for externally started runs
- Register safety: emergency stop first, restore the previous set on failure, and keep the emergency stop if that restore also fails
- Acceptance against the release build with real Windows input, including selected-macro playback, workflow stop during a delay, held-key release, lease conflicts and rapid repeated shortcuts

Acceptance evidence for Phase 3A.1 is recorded in [.uda-test/README.md](.uda-test/README.md).

Known limits after 3A.1: optional Start/Stop defaults are unassigned, and a combination already owned by another program has to be changed by the user.

## Phase 3A.2 (done, Windows-accepted)

- Shared shortcut-release barrier for every hotkey-started automation: tracks the triggering virtual keys, accepts either left/right modifier, settles for 15 ms, times out at 1.2 s, and is cancelled by Stop or Emergency Stop
- No automated input before the barrier passes; a timeout is an actionable error and a pending start cannot block later starts
- Shared `InputSafety` policy wrapped around the mouse, keyboard and macro devices, so all four tools and nested Run Macro nodes obey the same rules
- Optional session-only target-window lock by HWND plus owning PID and process creation time
- Foreground-only enforcement before every press, point-inside-window and `WindowFromPoint` ownership checks, current-cursor validation, and release without blocking
- Focus-loss detection during delays, waits and held keys; failed target checks report a failure, release owned input and release the lease
- Settings → Input safety: window picker with title, process, PID, foreground and availability; lock enable/disable, missing-target and focus warnings, lock explanation
- Deterministic fake-probe tests for barrier success, timeout, cancellation, modifier variants, identity mismatch, disappearance, focus loss, occluded and out-of-bounds points, current cursor, guarded releases and held-key focus loss
- Acceptance against the release build with real Windows input, including target-side key logs and a foreign overlay

Acceptance evidence for Phase 3A.2 is recorded in [.uda-test/README.md](.uda-test/README.md).

Known limits after 3A.2: target lock is Windows-only and session-only, it requires the target to be foreground and never raises it, and a focus change between the final check and the OS call remains an unavoidable race. The barrier waits at most 1.2 s and cannot release a user's physical keys.

## Phase 3B.2 (implemented and Windows desktop-tested)

- Four local templates (Simple click loop, Keyboard sequence, Conditional action, Counter-based repetition) that create new, editable schema-2 workflows with bounded defaults
- Bounded Undo/Redo for additions, deletions, moves, connections and inspector edits, with document-scoped history
- A Workflow Issues panel backed by the authoritative Rust check: severity, node, plain-English explanation, suggested fix and jump-to-node
- Fit view, Center selected, contextual required fields, warnings and clearer node/branch labels
- Dry Run/Simulation: the same Rust plan, conditions, loops, variables, joins and trace without any OS input or input lease
- Explicit execution clock in Rust, with deterministic exact-boundary and nested-loop timeout tests while production keeps the one-hour limit
- Trace improvements: relative time, event type, node title, loop iteration and branch; still bounded at 50 rows
- Real-Windows acceptance: templates, undo/redo, validation, simulation/cancellation, real execution, safety regressions, restart persistence, three window sizes, 50/100-node measurements, and a 50-simulation plus 20-real-run resource soak

## Phase 3B.1 (implemented and Windows desktop-tested)

- Schema 2 workflow files: up to 16 typed Number, Boolean and String variables with initial values, alongside the existing schema 1 format
- Named ports (`next`, `true`, `false`, `body`, `exit`) and a validated cursor interpreter: branches, joins and structured loops, with only a Loop Body back-edge allowed to cycle
- Set Variable, Increment Variable, Condition and Loop nodes; comparisons and loop conditions are typed and checked before any input is sent
- Bounded execution: 1000 loop iterations, 8 nested loops, 100 000 steps and one hour per run, plus live variables, current branch/loop and a 50-row trace
- Editor support: Variables panel, inspectors for the new nodes, named handles and port labels, live run values and trace; schema 1 workflows still load and are upgraded to schema 2 on save
- Deterministic Rust and frontend tests plus real-desktop acceptance: branch selection, counted/while/nested loops, joins, invalid-graph rejection, restart persistence, schema 1 compatibility and a 50-run resource soak are recorded in [.uda-test/README.md](.uda-test/README.md)

## Phase 3C (done, Windows-accepted; final installer verified for personal beta)

- One instance per Windows session: a second launch exits in 105 ms and asks the existing window to come forward, so two copies cannot hold independent input leases or compete for global shortcuts
- Installer lifecycle against 52 real data files: install, run the installed build, uninstall and reinstall left every SHA-256 hash unchanged; uninstall removes the program and shortcut but keeps user data by design
- Emergency-stop fallback: a refused configured shortcut falls back to the emergency stop alone, then to the built-in `Ctrl+Alt+Shift+Pause`, with the failure chain shown in Settings
- Corrupt settings are preserved as `settings.json.corrupt` before defaults are used, instead of being silently replaced
- Accessible shell: a skip link and a page-name-only live region replace the whole scrolling area as a live region; the unimplemented "My Automations" placeholder was removed
- Regression tests for negative multi-monitor coordinates, the emergency fallback, corrupt-settings recovery, the app shell and 42-workflow data integrity; 283 Rust and 149 frontend tests pass
- Real-Windows measurements: 69 ms emergency key release, 4 ms focus-loss release, 39 ms close release, 24 ms fallback-emergency release, and bounded 50-open and action-soak resource runs recorded in [.uda-test/README.md](.uda-test/README.md)
- Final package gate: the NSIS installer from `aa80503` was hash-recorded, installed, launched without development tooling, exercised through all four tools plus hotkeys/emergency stop, uninstalled and reinstalled; its payload is byte-identical to the tested release executable apart from the three-byte Tauri bundle marker, and all 52 saved-data hashes matched after the test-selection restore. Classified **ready for personal beta**; clean-machine, multi-monitor, mixed-DPI and screen-reader testing remain outstanding.

## Phase 3D (done, Windows desktop-tested)

- Development-only MCP server at `tools/uda-dev-mcp/`: stdio transport, official MCP TypeScript SDK, separate private dependency tree, no production or installer changes
- Six bounded tools: `uda_get_state`, `uda_validate_workflow`, `uda_run_test`, `uda_get_evidence`, `uda_get_resources`, `uda_cleanup_test`
- Twelve fixed scenarios covering app identity, good/bad validation, schema-1 compatibility, condition/counted/variable/nested-loop/macro dry runs, profile integrity, a 50-simulation soak and one controlled real-input branch
- Two read-only Tauri status commands (`app_info`, `input_lease_status`) so the MCP never infers app identity, debug mode, synthetic root or lease ownership
- Disposable 42-workflow profile, fixed fixture allowlist, 512 KiB document bound, 64 000-character result bound, 256 KiB evidence bound
- Refusal tests for traversal, junction escape, real-profile writes, unrelated PIDs, cleanup of unknown processes, release builds, overlapping runs and restarted sessions
- Freebuff discovery and live invocation verified through the CLI's trusted repository configuration; the current Desktop session needs a restart to load the new server
- Measurements: 8.6 ms tool discovery, 185.6 ms median state query, 172.7 ms median validation, 719.9 ms median input-free run, 20/20 dry runs passed, idle MCP 32.77 MB private / 64.30 MB working set

## Phase 3B: Richer workflows (remaining)

- Simple triggers, still as data rather than scripts
- Node duplication and multi-select editing
- My Automations library on top of the saved workflow library (the placeholder navigation entry was removed in 3C)
- A concurrency model beyond the single input lease (per-action reservations, queueing)

## Phase 4A: Window-relative automation (done, Windows desktop-tested)

- One shared `CoordinateMode` (`screen`/`window`) and resolver in `input/coordinates.rs` and `InputSafety::resolve`; the Auto Clicker, macro player and workflow Mouse Click nodes all dispatch through it
- Client-area coordinates are resolved from the live target immediately before each move, with identity, foreground, client bounds, point ownership, empty-geometry and integer-overflow checks
- Legacy `screen` documents remain physical screen pixels because every new field defaults to `screen`; new macro, workflow and clicker documents write the mode explicitly without a schema-version migration
- Recorder converts window-mode captures to client offsets and fails closed on focus loss, target loss or pointer exit; workflow validation refuses window clicks before input when no target is locked
- Rust 298, frontend 153 and MCP 38 tests pass; the exact target-side moving-window, five-click relative workflow and resize-refusal results are in [.uda-test/README.md](.uda-test/README.md#phase-4a-window-relative-acceptance-windows)

Known limits after 4A: real acceptance covers one 1920×1080 display at 125%; mixed-DPI and multi-monitor hardware remain unverified. A focus change between the final check and `SendInput` remains an unavoidable user-mode race. The recorder and target lock are Windows-only.

## Phase 4: Platform hardening

- Run the GUI, keyboard and hotkey tests on macOS and Linux X11
- Decide on Wayland support and document the outcome
- Installers for macOS and Linux; code signing and an update channel for Windows

## Later, not planned yet

- Image-recognition triggers
- Background-window targeting, only where the OS officially supports it
- Position picker that reports physical coordinates, removing the DPI manual-entry trap

## Phase 4A.1: precision and acceptance closure

Completed in this pass: press-time window re-resolution, cursor verification, client-point
preflight, one-use expiring preflight tickets with negative tests, and target-side proof under
stationary, moved-during-gap and resized conditions. Open before declaring the whole matrix closed:
relative recording, hotkey start, target disappearance/occlusion, emergency stop during a relative
hold, restart persistence, resource soak, and mixed-DPI/multi-monitor hardware. Phase 4B has not
started.

## Phase 4A.2: gate enforcement, real acceptance blocked

Low-level senders now require the centralized `Invoke-GatedInput.ps1` ticket, closing the
direct-injection bypass. The real Windows rerun was blocked because an unrelated Roblox
window owned the foreground and the approved target could not be raised; no input was sent.
Recorder, hotkey, disappearance/occlusion, Emergency Stop, restart and soak acceptance remain
open, so Phase 4A is not signed off. Phase 4B has not started.

## Phase 4A.3: unified gate, positive attempt blocked

The PowerShell ticket is now the only authorization implementation. It binds process creation
identity and consumes atomically; the duplicate JavaScript gate was deleted. Twenty-nine historical
JavaScript real-input drivers and the MCP real-input scenario are retired at source, and a thin Node
adapter calls the PowerShell boundary. Authorization, sender-refusal and adapter tests pass.

The positive window-relative click remains **blocked**: the approved target was not running and an
unrelated Roblox window held the foreground. No target was raised and no input was sent. Recorder,
hotkey, disappearance/occlusion, Emergency Stop, restart persistence and soak acceptance remain
open, so Phase 4A is still not signed off. Phase 4B has not started.

## Phase 4A.4: fail-closed remediation and input isolation

The Phase 4A.3 unintended-input incident was investigated and reproduced. The seven sender
scripts and four native-capable helpers were retired at source; native dispatch now exists only in
one production adapter reached through an explicit authorization object and injected execution
adapter. Missing authorization, binder errors, non-terminating errors, malformed results, target
changes, cancellation, adapter initialization failure and ticket replay all terminate before
dispatch. A mock-only suite and static checks verify the boundary without a target.

No live mouse, keyboard, hotkey, emergency-stop or focus test was run. Phase 4A.5 independently
audited the boundary, retired the UIA Start/Stop driver and historical runners, fixed the adapter-
exception success report, removed generic CDP evaluation, and tightened ticket/result validation.
Positive acceptance is still **Blocked** pending an explicitly isolated desktop and the readiness
checklist. MCP real input remains retired; `cdp.mjs` and `App.ps1` mutation paths are restricted to
fixed read-only diagnostics and bounded navigation. Phase 4A is not signed off and Phase 4B has
not started.

## Phase 4A.5-F: native dispatch retirement (input-free remediation)

The Phase 4A.5-R review found that the PowerShell adapter used primary-screen coordinates for a
virtual desktop, checked target ownership only once before multi-event sequences, accepted a null
adapter result as success, allowed arbitrary global chords and did not inherit the application's
Rust input lease. Option C was selected: remove the duplicate engine rather than patch a second
safety implementation.

- Deleted `NativeInputAdapter.ps1`, `Invoke-GatedInput.ps1`, the Node adapter and its tests.
- Retained `AcceptanceExecution.ps1` only as an input-free contract with a typed mock result,
  explicit attempt/success stages and no production caller.
- Added strict scalar authorization types, an approved combination allowlist, session-owned MCP
  evidence retrieval, confined screenshot output and safer atomic evidence writes.
- Excluded the remaining focus-changing helpers from supported live acceptance and documented the
  future Rust-path design without implementing or executing it.

No live input was sent. The remaining full verification counts are in
[`.uda-test/README.md`](.uda-test/README.md#phase-4a5-f-native-dispatch-retirement). Phase 4A is
not signed off; Phase 4B has not started.

## Phase 4A.6A: fake-device acceptance harness

- Added a test-only harness that exercises the existing Rust executor, safety guard, lease and
  cancellation through a fake device and synthetic probes, with ten fixed scenarios and an
  independent evidence verifier. Design: [`docs/PHASE_4A_6A_ACCEPTANCE_DESIGN.md`](docs/PHASE_4A_6A_ACCEPTANCE_DESIGN.md).
- No real input was sent. Real OS delivery is NOT TESTED. Phase 4A.5-R2 was a same-author review,
  so independent review is still pending. Phases 4A.6B and 4B have not started.
