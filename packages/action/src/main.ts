import { ConfigError } from '@usertwin/core';
import { readInputs } from './inputs.js';

export function main(env: Readonly<Record<string, string | undefined>>): number {
  try {
    const inputs = readInputs(env);
    process.stdout.write(`usertwin: ${String(inputs.personas.length)} persona(s) x ${String(inputs.runs)} run(s) against ${inputs.url}\n`);
    return 0;
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stdout.write(`::error::${error.message.replace(/\r?\n/g, ' ')}\n`);
      return 2;
    }
    throw error;
  }
}

process.exitCode = main(process.env);
