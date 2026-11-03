# UDA development MCP

A small, local [Model Context Protocol](https://modelcontextprotocol.io/) server that lets Freebuff
inspect and exercise the Universal Automation Windows debug build through six bounded tools. It is a
development harness, **not** a user-facing feature, a general desktop-control API or an input
injection backend.

The production application, its installer and the user profile are not modified. The MCP uses the
existing read-only Tauri commands, the Rust workflow validator, the restricted cdp transport and
input-free acceptance fixtures.

## What it can and cannot do

| Can                                                     | Cannot                                                           |
| ------------------------------------------------------- | ---------------------------------------------------------------- |
| Read the debug app's own status                         | Launch or kill the app or a target it did not spawn              |
| Validate a workflow with the authoritative Rust planner | Import, save or delete a workflow in the user library            |
| Run a fixed, bounded acceptance scenario                | Accept a shell command, arbitrary CDP expression or screen point |
| Read structured evidence for an MCP run                 | Read an arbitrary path, user macro or private backup             |
| Measure the app and direct WebView2 children            | Attach to an unrelated process because its name matches          |
| Stop its own workflow and release its own target lock   | Delete the real profile, recursive directories or evidence       |

The MCP never sends input. Real-input scenarios were retired in Phase 4A.3 because an MCP-owned
in-memory gate was a second, weaker authorization system. `real-branch-true` is retained only as a
fixed compatibility id that fails before target access. The PowerShell native adapter was retired
in Phase 4A.5-F; future real acceptance must use the application's Rust guarded path. Simulation
uses `workflow_simulate`, which creates no device and takes no lease.

## Prerequisites

- Windows 10/11 x64.
- Node.js 20+.
- Rust 1.85+ for the debug app.
- The normal Tauri prerequisites for this repository.
- A running Vite dev server, because a plain `cargo build` debug app loads `http://localhost:1420`.
- The built debug executable:
  `src-tauri/target/debug/universal-desktop-automation.exe`.

Install the MCP's private dependency once:

```bash
npm install --prefix tools/uda-dev-mcp
```

This dependency is separate from the app's `package.json`; it cannot change the production build.

## Start a test session

Ordinary scenarios need three processes: Vite, the debug app on a disposable profile, and the
approved `KeyTarget` window.

```bash
# Terminal 1: app frontend
npm run dev:web

# Terminal 2: disposable 42-workflow profile and debug app
node tools/uda-dev-mcp/scripts/make-profile.mjs
cd src-tauri && cargo build && cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File .uda-test/StartApp.ps1 `
  -Exe (Resolve-Path src-tauri/target/debug/universal-desktop-automation.exe) `
  -DataRoot (Resolve-Path tools/uda-dev-mcp/work/profiles/acceptance)
```

`StartApp.ps1` opens the test-only devtools port and refuses to start a second instance. It waits
until the page is visible. `UDA_TEST_DATA_DIR` is compiled into debug builds only; a release build
ignores it.

No target window is needed. The MCP has no real-input scenario in Phase 4A.4, so every scenario is
read-only or input-free simulation. Do not start a target for an MCP run and do not use these
scenarios as live acceptance.

Check the server without an MCP client:

```bash
node tools/uda-dev-mcp/src/index.mjs --health
node tools/uda-dev-mcp/scripts/probe.mjs uda_get_state
```

## Freebuff configuration

The repository-scoped `.agents/mcp.json` registers the server:

```json
{
  "mcpServers": {
    "uda-dev": {
      "type": "stdio",
      "command": "node",
      "args": ["tools/uda-dev-mcp/src/index.mjs"]
    }
  }
}
```

Freebuff loads it from the repository root when the session is started with repository agent
configuration trusted (`freebuff --trust-agents`). A Freebuff Desktop session that was already open
before the file existed keeps its startup tool list; start a new session to discover `Uda-Dev`.

## Tools

Every response uses one envelope: `tool`, `requestId`, optional `runId`, `outcome`, `timestamp`,
`data`, `warnings`, `error`. Errors carry a stable code such as `APP_NOT_RUNNING`,
`INVALID_WORKFLOW`, `INVALID_SCENARIO`, `PREFLIGHT_FAILED`, `TARGET_NOT_FOREGROUND`,
`TEST_TIMEOUT`, `LEASE_CONFLICT`, `EVIDENCE_NOT_FOUND`, `UNSUPPORTED_PLATFORM`,
`REAL_PROFILE_WRITE_REFUSED`, `CLEANUP_REFUSED`, `UNRELATED_PROCESS` or `PATH_REFUSED`.

| Tool                    | Inputs                             | Behaviour                                                                                                      |
| ----------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `uda_get_state`         | none                               | Reads app identity, tool states, workflow state, lease owner, target lock, hotkey error. Returns `unavailable` |
| `uda_validate_workflow` | `fixture` or `document` (one only) | Calls the Rust `workflow_validate` and `workflow_check`; returns validity, counts, variables and issues        |
| `uda_run_test`          | `scenario`, optional `parameters`  | Runs one allowlisted, bounded scenario; no parameters are accepted by current scenarios                        |
| `uda_get_evidence`      | `runId`                            | Reads bounded evidence for a run owned by the current MCP session                                              |
| `uda_get_resources`     | optional `pid`, `includeWebView`   | Measures the app process reported by `app_info`; a different PID is refused                                    |
| `uda_cleanup_test`      | optional `runId`, `closeApp`       | Stops the active MCP run, releases its lock; refuses to close an app it did not launch                         |

A document is limited to 512 KiB. A result is limited to 64 000 characters in both its text and
structured form; an oversized result is replaced by a short preview and a note to use the run ID.
Evidence is limited to 256 KiB per run.

## Scenarios

Scenario IDs are fixed. Unknown IDs and any parameters are rejected before the app is touched.

| Scenario                | Input | Expected result                                                         |
| ----------------------- | ----- | ----------------------------------------------------------------------- |
| `state`                 | none  | Debug app reports identity and idle state                               |
| `validate-good`         | none  | Valid counted-loop fixture has no issues                                |
| `validate-bad`          | none  | Missing-End fixture is rejected with an End-related issue               |
| `schema-migration`      | none  | Schema-1 fixture stays readable and is not rewritten                    |
| `dry-run-condition`     | none  | True branch runs once; False branch sends nothing; mode `simulation`    |
| `dry-run-counted-loop`  | none  | Loop body runs exactly three times                                      |
| `dry-run-variable-loop` | none  | Counter-driven loop reaches 3 and sends three key nodes (simulated)     |
| `dry-run-nested-loop`   | none  | Outer 2 and inner 2 produce four delay completions                      |
| `dry-run-macro`         | none  | Run Macro completes three times with no playback engine call            |
| `profile-integrity`     | none  | A dry run leaves all 44 synthetic profile files byte-identical          |
| `resource-soak`         | none  | 50 simulations complete, no lease is held, before/after resources match |
| `real-branch-true`      | none  | Retired compatibility id; fails before target access and sends nothing  |

`real-branch-true` sends no input. It is retained only so an older client receives a clear retired
error rather than an unknown-scenario answer. There is no MCP scenario that starts an automation
engine, requests a target, raises a window or accepts a coordinate.

## Evidence

Evidence is written atomically under `tools/uda-dev-mcp/evidence/<runId>.json` (ignored by git); the
temporary file uses exclusive creation, an unpredictable name, same-directory storage and cleanup
on failure. Evidence retrieval is session-scoped. Each
file contains the scenario, expected and actual outcome, timestamps, duration, app identity, target
safety result, cleanup result and bounded target-side event summaries. Raw key logs, macro contents
and window contents are never copied into evidence.

The disposable profile is under `tools/uda-dev-mcp/work/` (also ignored). The MCP refuses to run a
test if the app's reported data root is not inside `.uda-test/` or this work directory, and refuses
if it is the real `%APPDATA%\dev.uda.desktop` profile.

## Trust boundary

```
Freebuff
  │ MCP stdio (six validated tools)
  ▼
tools/uda-dev-mcp
  │ read-only Tauri queries through the restricted cdp transport
  ▼
debug app (synthetic profile)
  │ workflow_simulate only
  ▼
no OS input (simulation has no device and takes no lease)
```

- Freebuff can choose only a tool, an allowlisted scenario ID, a fixture name, a bounded document,
  a run ID, an app PID it already reported and two booleans.
- Paths are resolved and checked by real path; existing symlinks and junctions that escape their
  root are rejected. Evidence and profiles are created only under their own roots.
- The MCP has no HTTP listener, no remote calls, no shell tool, no dynamic script tool and no
  process-termination tool. It runs as an ordinary child of the MCP client.
- Real input does not belong to the MCP. The former target preflight and real-input scenario are
  retired, and the PowerShell adapter was removed in 4A.5-F. No MCP tool can request a target.
- Simulation cannot fall through to real input: `workflow_simulate` has no device and never calls
  the macro playback engine.
- The app is started outside the MCP and is therefore never claimed as MCP-owned. The
  cleanup tool stops only the active workflow and releases the lock recorded in the current MCP
  session. A restarted MCP cannot claim an earlier process or run.

## Tests and measurements

```bash
cd tools/uda-dev-mcp && npm test       # unit/security tests, no app needed
node scripts/probe.mjs                 # protocol discovery and six schemas
node scripts/check-fixtures.mjs        # every fixture against the live Rust planner
node scripts/run-acceptance.mjs        # input-free scenarios
node scripts/bench.mjs                 # 50 state reads, 20 validations, 20 dry runs
```

Measured on Windows 11 (1920×1080, 125%), Node 24.21, debug app, 2026-10-31:

| Measure                        | Result                                                          |
| ------------------------------ | --------------------------------------------------------------- |
| Server connect                 | 482.7 ms (Node startup + MCP initialize)                        |
| Tool discovery                 | 8.6 ms                                                          |
| `uda_get_state` (50 calls)     | median 185.6 ms, p95 191.5 ms, 3 671-byte result                |
| Validation (20 calls)          | median 172.7 ms, p95 190.3 ms, 375-byte result                  |
| Input-free dry run (20 runs)   | all 20 passed; median 719.9 ms, p95 769.3 ms, 1 450 bytes       |
| Idle MCP process after the run | 11 threads, 196 handles, 32.77 MB private, 64.30 MB working set |
| Idle CPU (5.5 s window)        | below process CPU resolution; reported as 0.0%                  |

State and validation latency is dominated by the devtools round trip and the app's own status
queries, not by the MCP process. The dry-run latency includes app-side polling until completion.

## Troubleshooting

| Symptom                      | Cause and action                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `APP_NOT_RUNNING`            | Vite or the debug app is down, or the devtools port is closed. Start the app with `StartApp.ps1`.     |
| `UNSUPPORTED_PLATFORM`       | A release build is running. `uda_run_test` requires the debug build with `app_info`.                  |
| `REAL_PROFILE_WRITE_REFUSED` | The app is using the real profile. Close it and launch with `UDA_TEST_DATA_DIR` under this tool.      |
| `EVIDENCE_NOT_FOUND`         | The run ID is unknown, not owned by this MCP session, or the evidence was deleted.                    |
| `CLEANUP_REFUSED`            | The requested run is not active, or `closeApp` was asked for an app this MCP did not launch.          |
| Tools absent in Freebuff     | The session started before `.agents/mcp.json` existed or repository agents were not trusted. Restart. |

## Limitations

- Windows only, because the app and WebView2 measurements are Windows-specific.
- Debug build only for `uda_run_test`; `uda_get_state` and validation can report a running release
  build but cannot use the synthetic-profile guarantee.
- The app must already be running. The MCP deliberately has no launch or arbitrary
  process-control tool.
- No evidence retention policy beyond the 256 KiB per-run limit; the evidence directory grows until
  it is pruned manually. It is ignored by git.
- The MCP is not a desktop automation driver. It can read, validate and simulate, but cannot start
  an automation engine, inject OS input or manipulate a window.
- A Freebuff Desktop session that was already running when the project MCP entry was added must be
  restarted before its tool list includes `Uda-Dev`.

## Real-input authorization

Phase 4A.4 removes real input from the MCP entirely. `real-branch-true` is retired before target
access. Phase 4A.5-F removes the duplicate PowerShell native adapter as well; future real
acceptance is specified against the application's Rust safety path in `.uda-test/LIVE_ACCEPTANCE.md`.

The MCP's own calls use the fixed `cdp.mjs op` allowlist, not generic JavaScript evaluation.
`app-state`, `app-validate`, `app-simulate`, `app-stop` and `app-unlock` are the only app
operations; validation and simulation receive a bounded workflow document on stdin. `eval`,
`evalfile`, UI mutation, webview input and soak commands are removed. This is a supported-interface
restriction, not a sandbox against a developer who edits the driver or calls Windows APIs directly.
