/** Raised when model output cannot be turned into a valid action, even after one retry. */
export class AgentError extends Error {
  override readonly name = 'AgentError';
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
  }
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export class LlmError extends Error {
  override readonly name = 'LlmError';
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
