#!/usr/bin/env node
// Entry script for the kimi-code PreToolUse hook.
//
// Installed by /k3:setup as a managed block in ~/.kimi-code/config.toml:
//
//   [[hooks]]
//   event = "PreToolUse"
//   command = "'/abs/path/to/node' '/abs/path/to/dist/hooks/approval-hook.js'"
//   timeout = 15
//
// Hook protocol:
//
//   stdin:  full hook payload as JSON
//   stdout: optional structured JSON (only consulted when exit code is 0)
//   stderr: free-form reason
//   exit 0: allow (with optional structured override)
//   exit 2: deny — `stderr.trim()` becomes the reason surfaced to the model
//   any other exit code: fall through to allow (fail-open)
//
// Exit 2 + stderr avoids structured-output version-skew hazards, and the
// runner short-circuits it before reading structured output. Because any other
// exit fails open upstream, every code path here is wrapped so an unexpected
// error exits 2 with a "hook misconfigured" reason instead.
//
// kimi-code spawns the command with `shell: true`. The canonical command is two
// shell-quoted absolute tokens — the resolved Node binary and hook script — so
// `/bin/sh -c` does not depend on its working directory or PATH.
import { HOOK_DECISION_DEADLINE_MS, HOOK_TEST_DELAY_ENV } from "./hook-timing.js";
const STDIN_TIMEOUT_MS = 5_000;
const labelled = (process.env.K3_PLUGIN_CC_CMD ?? "").length > 0;
const DEADLINE_REASON = `k3-plugin-cc safety hook: no decision within ${HOOK_DECISION_DEADLINE_MS / 1000}s; ` +
    "the tool call is denied because a hook that times out would be read as allow.";
armDecisionDeadline();
async function main() {
    const { decideHookOutcome } = await import("./approval-policy.js");
    const { evaluateRescueHookRequest } = await import("../rescue-approval.js");
    const stdinText = await readStdinWithTimeout(STDIN_TIMEOUT_MS);
    let input;
    try {
        const parsed = JSON.parse(stdinText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error("hook payload must be a JSON object");
        }
        input = parsed;
    }
    catch (err) {
        failClosed(`stdin was not a JSON object: ${formatErr(err)}`);
        return;
    }
    await testOnlyDelay(process.env[HOOK_TEST_DELAY_ENV]);
    const decision = await decideHookOutcome(input, {
        commandLabel: process.env.K3_PLUGIN_CC_CMD,
        operationKind: process.env.K3_PLUGIN_CC_OPERATION,
        rescueEvaluator: evaluateRescueHookRequest,
        // Trusted root for rescue/pursue/swarm-write. Set by the plugin spawn; the
        // model inside kimi cannot forge it and hook payload cwd is not trusted.
        trustedWorkspaceRoot: process.env.K3_PLUGIN_CC_WORKSPACE_ROOT,
    });
    if (decision.decision === "deny") {
        // stderr.trim() in runner.ts:118 becomes the model-visible reason.
        process.stderr.write(`${decision.reason ?? "denied"}\n`);
        process.exit(2);
        return;
    }
    // The timer cannot fire while synchronous work blocks the event loop, so an
    // allow reached past the deadline is turned into a deny here.
    if (pastDeadline())
        denyForDeadline();
    process.exit(0);
}
/** True for a labelled call once the deadline, counted from process start, has passed. */
function pastDeadline() {
    return labelled && performance.now() >= HOOK_DECISION_DEADLINE_MS;
}
function denyForDeadline() {
    process.stderr.write(`${DEADLINE_REASON}\n`);
    process.exit(2);
}
/**
 * A timed-out hook is ALLOW upstream, so a labelled call that has not decided
 * within HOOK_DECISION_DEADLINE_MS (below the installed timeout) denies. The
 * deadline is counted from process start (`performance.now()`), so Node
 * startup and module load count against it, and it is armed before the policy
 * modules load. The timer is unref'd so it never keeps a decided process
 * alive; a stall with nothing pending would then drain the loop and exit 0,
 * so `beforeExit` denies too; main checks the elapsed time once more before
 * an allow. Unlabelled calls are out-of-plugin use and keep their exit-0
 * behaviour (upstream v3.0.0, 98ec944, H-3, hardened in this fork).
 */
function armDecisionDeadline() {
    if (!labelled)
        return;
    setTimeout(denyForDeadline, Math.max(0, HOOK_DECISION_DEADLINE_MS - performance.now())).unref();
    process.once("beforeExit", denyForDeadline);
}
async function testOnlyDelay(value) {
    if (value === undefined || value.length === 0)
        return;
    if (value === "hang") {
        await new Promise(() => { });
        return;
    }
    if (value.startsWith("busy:")) {
        const until = performance.now() + Number(value.slice("busy:".length));
        while (performance.now() < until) {
            // synchronous stall: blocks the event loop, so no timer can fire
        }
        return;
    }
    const ms = Number(value);
    if (Number.isSafeInteger(ms) && ms > 0)
        await new Promise((resolve) => setTimeout(resolve, ms));
}
function failClosed(reason) {
    process.stderr.write(`k3-plugin-cc safety hook misconfigured: ${reason}\n`);
    process.exit(2);
}
function formatErr(err) {
    return err instanceof Error ? err.message : String(err);
}
function readStdinWithTimeout(timeoutMs) {
    return new Promise((resolve, reject) => {
        let buf = "";
        let settled = false;
        const finish = (value) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            if (value instanceof Error)
                reject(value);
            else
                resolve(value);
        };
        const timer = setTimeout(() => {
            finish(new Error(`stdin did not close within ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref();
        try {
            process.stdin.setEncoding("utf8");
        }
        catch {
            // some test harnesses pre-encode; fine to ignore
        }
        process.stdin.on("data", (chunk) => {
            buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        });
        process.stdin.on("end", () => finish(buf));
        process.stdin.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
    });
}
main().catch((err) => {
    failClosed(`uncaught error: ${formatErr(err)}`);
});
