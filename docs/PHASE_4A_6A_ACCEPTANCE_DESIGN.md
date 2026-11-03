# Phase 4A.6A — Rust-Path Acceptance Harness (Design)

Baseline: `1884ec849ac2c404973e027fe4f651e213286122` (branch `main`).

## Goals

- Exercise UDA's existing Rust automation control flow (workflow executor, macro
  playback, `InputSafety` guard, input lease, cancellation, held-input release) through
  **fake input devices** and **synthetic window probes**.
- Produce deterministic, typed evidence per fixed scenario.
- Verify that evidence with a verifier that is separate from the execution decision.

## Non-goals

- No real keyboard or mouse input. No native input adapter is constructed.
- No global hotkeys, foreground changes, live target applications, or installer work.
- No ignored OS-input tests are run. Phase 4A.6B and 4B are not started.
- No new input engine, no duplicated coordinate or target logic, no MCP tool, no Tauri command.

## Acceptance modes

- **A. Input-free simulation** (`run_simulated`, `Control::simulated`). Existing behaviour.
  Not changed by this phase.
- **B. Fake-device acceptance** (this phase). Real `run_plan` control flow, real
  `InputSafety` guard (`guard_macro`), real `InputLease`, real `Control` cancellation.
  The device under test is a fake `MacroInput` that records events and moves a synthetic
  cursor. Real OS delivery is always reported as **NOT TESTED**.
- **C. Future isolated live acceptance.** Not implemented. Requires an explicitly approved
  Windows VM or dedicated desktop, a real guarded device, and a separate phase.

## Reused components

| Component                                              | Location                | Use                                                              |
| ------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------- |
| `run_plan` / `Control` / `Outcome`                     | `workflows/executor.rs` | Real workflow cursor, stop, pause, trace                         |
| `WorkflowPlan`, `PlannedStep`, `PlannedAction`         | `workflows/validate.rs` | Plan under test                                                  |
| `MacroInput`                                           | `macros/playback.rs`    | Seam for the fake device                                         |
| `InputSafety`, `guard_macro`, `lock_to`, `WindowProbe` | `input/safety.rs`       | Real target lock, resolver, point ownership, cursor verification |
| `InputLease`, `Owner`                                  | `input/lease.rs`        | Real exclusive lease                                             |
| `CoordinateSpec`                                       | `input/coordinates.rs`  | Window-relative points                                           |

No production file is modified. The harness is a single `#[cfg(test)]` module
(`src-tauri/src/acceptance.rs`), declared in `lib.rs`. In a normal build it is not
compiled at all.

## Scenario registry

A closed Rust enum with ten variants, parsed only from fixed IDs:

`target-valid-click`, `target-moved-window-relative`, `target-foreground-lost`,
`target-identity-changed`, `target-point-occluded`, `cancel-before-press`,
`cancel-during-hold`, `lease-conflict`, `emergency-stop`, `release-after-error`.

Unknown IDs are rejected. No caller supplies coordinates, paths, targets or payloads.

## State machine

`CREATED → VALIDATED → AUTHORIZED → LEASED → EXECUTING → VERIFYING → COMPLETED`

Terminal failures: `REFUSED` (before execution: missing lock, lease conflict),
`CANCELLED` (`Outcome::Stopped`), `FAILED` (`Outcome::Failed`, including safety refusals
during execution), `CLEANUP_FAILED` (owned input still held after the run).

Rules enforced by the runner and checked by the verifier:

- No execution before validation.
- No execution without explicit synthetic authorization (scenario is in the registry).
- No execution without a target lock.
- No execution without lease ownership. The lease is released on every exit path.
- No success before verification, and no success when cleanup fails.
- A run ID cannot be reused.

## Authorization and target identity

Every run locks a synthetic window through the real `InputSafety::lock_to`, using a
synthetic `WindowProbe` (HWND, PID, process creation time, client rect, point owner,
foreground, cursor). The probe never touches the desktop. Production rules are not
relaxed: missing lock, changed identity, foreground mismatch, out-of-client points and
unowned points are rejected by the real guard.

## Fake input device

`FakeDevice` implements `MacroInput`. It records a sequence of events
(`move x,y`, `down B`, `up B`, `kdown K`, `kup K`), tracks held inputs, moves the
synthetic cursor on each move, and can inject a send failure, a stop request, or a
probe mutation after the Nth send. It is always wrapped by `InputSafety::guard_macro`,
exactly as production wraps the native device.

## Cancellation, timeout and cleanup

- Cancellation uses the real `Control::request_stop`. Emergency Stop is modelled as the
  same stop path, because production `stop_all` only calls `request_stop`.
- Held-input cleanup relies on the executor's own release logic: a press that fails to
  release is retried once, and the run reports any input still held.
- Timeouts are **not exercised**. The runner has no clock, so `TIMED_OUT` is reserved in
  the state enum and no scenario reaches it. No sleeps and no background workers are
  introduced.

## Evidence record

Per run: run ID, scenario, synthetic target identity, authorization, lock status, lease
acquire/release, state transitions, planned action, resolved coordinates, fake event
sequence, held inputs after the run, outcome, expected events and verdict, and
`real_os_delivery: "NOT TESTED"`. Evidence is in memory. It is never written to disk.

## Independent verifier

`verify(evidence, expectation)` compares the recorded events, resolved coordinates,
target identity, outcome, held inputs and verdict with the expectation written
independently in the scenario table. It rejects missing, extra or reordered events,
wrong coordinates or target, duplicate execution, unreleased input, and contradictory
results. Negative tests corrupt evidence on purpose and expect rejection.

## Isolation limits

Structural isolation here is compile-time (`cfg(test)`, one module) plus a source scan
test that the harness does not name the native device factory, enigo, PowerShell or
process spawning. The fake device is a local type. This is a source-level guarantee, not
a sandbox: a future change could still wire a native device into the module. Review of
this module is required on any change.

## Findings from the real control-flow dump

Before the expectations were fixed, each scenario was run once against the real code and
its behaviour recorded. The expectations describe observed behaviour, not the scenario
names:

- `target-valid-click` and `target-moved-window-relative` complete with `Move, Move, Down,
Up` at the resolved coordinates.
- Foreground, identity and occlusion scenarios are refused before any event is sent.
- `cancel-before-press` stops with no events.
- `cancel-during-hold` is **not a real cancel**. The executor's click loop checks stop only
  before a press, so a stop requested during the hold does not interrupt it. The scenario
  records that the hold completes and is released.
- `emergency-stop` stops after the first cursor move, before any press.
- `release-after-error` recovers from one release failure, because the executor retries the
  release once. Only a persistent failure (two failures) yields `CLEANUP_FAILED` with one
  button still held.

## Test results (input-free)

- 27 acceptance tests pass (`cargo test acceptance`), no compiler warnings.
- Full `cargo test`: 328 passed, 1 ignored (`measure_coordinate_resolution`), 5 OS-input
  smoke tests ignored and not run.
- `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` pass.
- Real OS delivery: **NOT TESTED**.

## Review caveat

This design and implementation were written by the same author who produced the
Phase 4A.5-R2 review. It is not independent. An independent review is recommended after
commit.

## Future isolated live acceptance (C, not implemented)

- A separate Windows VM or dedicated desktop with a disposable user session.
- A real guarded device behind an explicit operator approval step.
- A synthetic target app that reports its own observations to an evidence sink.
- Emergency Stop and held-input release proven against the real OS.
- A separate phase and review before any run.
