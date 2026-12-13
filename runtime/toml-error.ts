// Backported from upstream v3.0.0 (c32cd13), where it lives in runtime/util.ts,
// a module the 2.5.6 line does not have.

/**
 * Where a smol-toml parse failed. Its own message quotes the neighbouring
 * source lines, and lines of kimi-code's config can hold credentials, so that
 * message must never reach an error, log or artifact.
 */
export function tomlErrorLocation(error: unknown): string {
  // `codeblock` marks a smol-toml TomlError; plain Errors also carry line/column under Bun.
  const { line, column, codeblock } = (typeof error === "object" && error !== null ? error : {}) as {
    line?: unknown;
    column?: unknown;
    codeblock?: unknown;
  };
  return typeof codeblock === "string" && typeof line === "number" && typeof column === "number"
    ? `syntax error at line ${line}, column ${column}`
    : "syntax error";
}
