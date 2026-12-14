// Timing shared by the installed managed block and the hook entry script.
// No imports: the hook entry loads this module before it arms its deadline,
// so it must cost nothing to load (upstream v3.0.0 keeps the same constants in
// hooks/hook-timing.ts; managed-block.ts re-exports them for the 2.5.6 line).
//
// kimi-code reads a hook that times out as ALLOW, so the hook must decide (or
// deny) before the installed timeout expires. Both values derive from one
// constant so they cannot drift.

/** `timeout` (seconds) written into every managed PreToolUse block. */
export const HOOK_TIMEOUT_S = 15;

/**
 * Fail-closed deadline for a labelled call, counted from process start
 * (`performance.now()`), so Node startup and module load count against it.
 * The 7 s margin covers what kimi-code's timer counts and this one cannot:
 * the shell wrapper's spawn, process exit and the close of both output pipes
 * (upstream v3.0.0, 98ec944, H-3, with a wider margin in this fork).
 */
export const HOOK_DECISION_DEADLINE_MS = HOOK_TIMEOUT_S * 1000 - 7_000;

/**
 * Test-only delay before the policy decision: milliseconds of idle wait,
 * `busy:<ms>` for a synchronous stall that blocks the event loop, or `hang`
 * for a promise that never settles. It can only push a decision into the
 * fail-closed deadline, and buildKimiCliEnvironment deletes it on every spawn,
 * so it never reaches a job's hook.
 */
export const HOOK_TEST_DELAY_ENV = "K3_PLUGIN_CC_HOOK_TEST_DELAY_MS";
