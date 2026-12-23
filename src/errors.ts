/** An expected failure. The hint tells the agent what to do next. */
export class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}
