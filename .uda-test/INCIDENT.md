# Phase 4A.3 unintended-input incident

Status: **confirmed safety defect**, preserved here without altering the original log. No
mouse input was sent. The incident is not reclassified as a test-only failure.

Evidence: [`evidence/phase4a3-negative-test-incident.log`](evidence/phase4a3-negative-test-incident.log)
(untracked; preserved byte-for-byte).

## What happened

A negative test called sender scripts without a ticket. In `SendCombo.ps1` and
`SendShortcut.ps1`, the authorization function had a mandatory `Scenario` parameter with
an empty-string validation attribute. PowerShell emitted a parameter-binding error, but
the sender script continued into its native dispatch section.

The resulting input reached the unrelated foreground window, Roblox:

- `Ctrl+Alt+F2` twice, from `SendCombo.ps1`.
- `Ctrl+Alt+Shift+Pause` once, from `SendShortcut.ps1`.

`SendClick.ps1` refused at its title guard, so no mouse event was sent. Modifiers were read
back as released afterwards. The unrelated application was not deliberately selected,
activated or otherwise manipulated by the harness.

## Immediate defect

The senders combined four responsibilities in one executable script body:

1. Call an authorization helper.
2. Continue unconditionally into native declarations.
3. Send input.
4. Rely on `$ErrorActionPreference` and exit-code inspection to notice failure.

The authorization helper's parameter binding failed. The sender did not require a
successful, explicit authorization return and had no terminal refusal branch. Execution
continued. `SendCombo`/`SendShortcut` exited 0 despite the failed authorization.

## Sequence

1. A negative test passes no `-Scenario`; the sender's `$Scenario` is an empty string.
2. `Use-AcceptanceTicket -Scenario $Scenario` fails parameter binding.
3. Under the sending process's effective error preference, that failure was
   non-terminating at the caller (the preserved log is the authoritative observation).
4. No authorization object is returned.
5. The sender does not check a result object, does not stop, and continues.
6. The native P/Invoke section is compiled and executes.
7. Input is delivered to whichever window owns the foreground.

## Architectural weakness

The safety property was “the next statement after authorization will not execute unless
authorization succeeds,” expressed by convention inside seven independent scripts. It was
not represented in the process structure:

- No typed/structurally validated authorization value was required by execution.
- A failed function call could produce no value and still be followed by side effects.
- `$ErrorActionPreference` was not set consistently.
- Exit status was not checked by the test runner as a dispatch oracle.
- Tests observed output text, not a count of attempted input operations.
- The senders retained native input code even after their authorization call.

Setting `$ErrorActionPreference = "Stop"` in every sender reduced the chance of a repeat
but did not remove the architectural weakness. Any new sender, or any reset of that
preference, could reintroduce the same shape.

## Why the earlier tests missed it

The Phase 4A.3 sender suite invoked real senders and checked exit codes/output markers. It
had no backend that could prove “zero dispatch attempts.” A script could print a refusal
and still have sent input, or send input and exit 0 while the test only inspected whether a
marker such as `sent` appeared. The test suite itself was therefore capable of causing the
incident it was meant to prevent.

## What prevents recurrence now

Phase 4A.4 removed every sender's native code. Phase 4A.5-F went further and removed the
PowerShell native adapter and its production entrypoint entirely. The seven sender files and
four other native-capable helpers remain terminal retirement shims (exit 25). There is no
supported PowerShell interface that can send input.

- Layer A returns a structurally validated authorization object with an explicit outcome.
- Layer B is retained as an input-free, mock-only contract. It requires that exact envelope, a
  consumed ticket, a live target recheck, cancellation state, a valid mock and a valid payload
  before it records a hypothetical dispatch.
- A refusal or exception at any earlier point returns a non-dispatched result.
- `Invoke-AcceptanceGate` catches authorization exceptions and malformed/missing output.
- There is no optional parameter that silently matches everything: missing scenario and
  missing action are refusals.
- The test suite uses a mock adapter and cannot import a native adapter or production entrypoint;
  neither exists now.
- A static test fails if native APIs appear outside the fixed recovery helper, or if the removed
  adapter/entrypoint is reintroduced.
- The exact mandatory-binding shape is exercised in the mock-only suite and must produce
  zero mock dispatches.

The remaining user-mode race between a Rust check and OS delivery is unchanged and is not claimed
to be eliminated. The application's Rust safety checks remain independent and mandatory for
production input; future acceptance must use them rather than a PowerShell bridge.
