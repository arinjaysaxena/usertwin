import { ConfigError, LlmError } from '@usertwin/core';
import { readInputs } from './inputs.js';
import { runAction } from './run.js';

export async function main(env: Readonly<Record<string, string | undefined>>): Promise<number> {
  const annotate = (message: string): void => {
    process.stdout.write(`::error::${message.replace(/\r?\n/g, ' ')}\n`);
  };
  try {
    const inputs = readInputs(env);
    process.stdout.write(`usertwin: ${String(inputs.personas.length)} persona(s) x ${String(inputs.runs)} run(s) against ${inputs.url}\n`);
    return (await runAction(inputs, env)).exitCode;
  } catch (error) {
    if (error instanceof ConfigError) {
      annotate(error.message);
      return 2;
    }
    annotate(error instanceof LlmError ? `model error: ${error.message}` : error instanceof Error ? error.message : String(error));
    return 2;
  }
}

process.exitCode = await main(process.env);
