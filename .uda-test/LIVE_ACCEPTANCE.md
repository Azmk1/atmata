# Live acceptance readiness checklist

Phase 4A.4 performs **no live input**. This checklist is a prerequisite record for a future
positive acceptance session after the new boundary has been reviewed. A checked box is not
evidence until the session log and target-side events are attached to the run record.

## Current status

- Live positive acceptance: **Blocked**.
- Reason: no isolated interactive desktop or VM has been explicitly provided, and an
  unrelated foreground application was present in the last attempt.
- Do not create, switch to, or modify a desktop session without explicit authorization.
- Do not use this checklist to justify a run now.

## Required before any live run

- [ ] A dedicated interactive Windows desktop or disposable VM is available and authorized
      for this test.
- [ ] No unrelated application is visible on that desktop. Close or move games, browsers,
      chat clients, password managers and production tools.
- [ ] The approved `KeyTarget.ps1` instance is already running. Record its PID, HWND, title,
      process creation time and ready-file path.
- [ ] The target is foreground because the tester put it there. The harness never raises or
      focuses it.
- [ ] The debug build is running with a synthetic `UDA_TEST_DATA_DIR` under `.uda-test/` and
      a test-only devtools port.
- [ ] The test scenario is fixed and bounded: one action, one target, one client coordinate,
      one short expiry. No soak, loop, emergency injection or exploratory input.
- [ ] A fresh authorization will be minted and consumed for that action. Do not reuse a
      ticket or an authorization object.
- [ ] The debug app has independently taken its target lock and will enforce foreground,
      identity, point ownership, lease, cancellation and release checks.
- [ ] `ReleaseKeys.ps1` is available as fixed key-up recovery, without being executed as part
      of the test.
- [ ] Event logging is enabled for both the harness result and the target's own log.
- [ ] A cleanup procedure is written down: stop the app through its UI, close only the test
      target, preserve evidence, and verify no keys or buttons remain down.
- [ ] The operator has an independent way to stop the test (physical keyboard/mouse or VM
      console) and knows not to interact with another window.

## Run discipline

1. Re-run the input-free suites and static checks.
2. Confirm the foreground belongs to the approved target using the read-only
   `ForegroundStatus.ps1`; stop on any mismatch.
3. Invoke exactly one review-approved production authorization and execution.
4. Verify the target-side event log, not an app counter.
5. Verify the authorization ticket is absent/consumed, the lease is free, and no key or
   button remains down.
6. Preserve the result even if it is a refusal. A refusal is not a pass.

## Stop conditions

Stop immediately without retrying input if any of the following occurs:

- foreground or target identity changes after the read-only check;
- a foreign window owns the point or the target title changes;
- an authority result is missing, malformed, expired, already consumed or refuses;
- a native adapter cannot initialize or a helper exits unexpectedly;
- an unrelated window appears or receives any event;
- any key or mouse button remains down after cleanup.

Do not “repair” a refusal by raising a window, changing the foreground, reusing a ticket or
running a sender directly. Record the refusal and return to the input-free phase.
