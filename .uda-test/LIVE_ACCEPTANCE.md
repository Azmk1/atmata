# Live acceptance readiness checklist

## Current status

- Live positive acceptance: **Blocked**.
- The PowerShell native adapter and its `Invoke-GatedInput.ps1` entrypoint were **removed** in
  Phase 4A.5-F. There is no supported PowerShell path that can send key or mouse input.
- No live input was sent in Phase 4A.4, 4A.5 or 4A.5-F.
- Do not use this document to justify a run now. It describes the conditions for a future,
  separately reviewed Rust-path acceptance design.

## Why the old checklist was insufficient

The previous checklist said the debug app independently enforced the target lock and lease while a
PowerShell adapter sent input. That was not true for the direct PowerShell path: it performed its
own checks and did not inherit the application's Rust `InputSafety` guards or input lease.

The old adapter also used primary-screen metrics for absolute mouse coordinates and checked target
ownership once before multi-event sequences. Those defects are removed with the adapter, not hidden
behind a new checklist.

## Future acceptance design (not implemented)

A future live flow must exercise UDA's real Rust path:

1. Use a disposable synthetic profile and an approved test target on an isolated interactive
   Windows desktop or VM.
2. Configure a bounded workflow or tool configuration through the debug app. The app, not a
   PowerShell adapter, must own the target selection, input lease, cancellation and held-input
   release.
3. Let the normal Rust controller and `InputSafety`-guarded device perform the authorized action.
   Do not add a bridge that lets a test harness bypass those guards.
4. Observe the target's own event log and the app's status. An OS call returning success is not
   target delivery.
5. Preserve refusals and failures as evidence. A refusal is not a pass.

No test-only input API is approved yet. Adding one requires its own threat model, bounded contract,
input-free tests and an independent review.

## Required before any future live run

- [ ] A dedicated interactive Windows desktop or disposable VM is available and explicitly
      authorized for this test.
- [ ] No unrelated application is visible on that desktop.
- [ ] The approved `KeyTarget.ps1` instance is already running and its identity is recorded.
- [ ] The target is foreground because the tester put it there. The test must not raise or focus it.
- [ ] The debug build uses a synthetic `UDA_TEST_DATA_DIR` and a test-only devtools port.
- [ ] The app itself owns the target lock and input lease for the run.
- [ ] The action is fixed and bounded: one target, one operation, one short duration. No soak,
      loop, emergency injection or exploratory input.
- [ ] A written cleanup procedure exists: stop through the app, close only the test target,
      preserve evidence and verify no key or button remains down.
- [ ] The operator has an independent way to stop the test and knows not to interact with another
      window.
- [ ] A new independent reviewer has examined the Rust-path design and the test-only seams.

## Explicit exclusions

The following are **not** part of supported live acceptance:

- `Preflight.ps1`, `RaiseTarget.ps1`, `FocusAfterHold.ps1`, `RestoreTarget.ps1` and
  `MoveTarget.ps1`. Several can change focus or geometry. They remain historical diagnostics and
  must not be used to prepare a live session.
- Any retired sender, the removed native adapter and the removed gated entrypoint.
- `cdp.mjs op app-unlock` or any operation that releases the app's target lock during a live run.
- `ReleaseKeys.ps1` as part of the test. It remains fixed key-up recovery for an operator after a
  hard failure; it is not a dispatch step.

## Stop conditions

Stop immediately without retrying input if any of the following occurs:

- the app reports a target or lease mismatch;
- foreground or target identity changes;
- a foreign window owns the point or the target title changes;
- the app refuses or the run errors;
- an unrelated window appears or receives any event;
- any key or mouse button remains down after cleanup.

Do not “repair” a refusal by raising a window, changing the foreground, reusing an authorization,
or running a retired script. Record the refusal and return to the input-free phase.
