export class AgentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "AGENT_ERROR") {
    super(message);
    this.name = "AgentError";
    this.status = status;
    this.code = code;
  }
}
