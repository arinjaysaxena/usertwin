// CLI: `usertwin personas` and `usertwin run <url> --persona <id> --task "<text>"`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { getPersona, listPersonas } from './personas.js';
import { createLlm } from './llm.js';
import { createPlaywrightDriver } from './driver.js';
import { runAgent } from './agent.js';
import { analyze } from './analysis.js';
import { renderReport } from './report.js';

export const USAGE = `usertwin - use your web app like a confused first-time user

Usage:
  usertwin personas
  usertwin run <url> --task "<text>" [--persona novice|skimmer|low-vision]
                     [--out usertwin-report] [--max-steps 25] [--model <name>]
                     [--base-url <url>] [--headed] [--json]

Env: USERTWIN_BASE_URL (default http://localhost:11434/v1), USERTWIN_MODEL, USERTWIN_API_KEY

Exit codes: 0 task completed, 1 UX problems found / task not completed, 2 usage or runtime error`;

/** Exit code: 0 only when the task was completed. */
export const exitCodeFor = (outcome) => (outcome === 'done' ? 0 : outcome === 'error' ? 2 : 1);

/**
 * Run the CLI. `deps` lets tests inject the driver factory and LLM so nothing real is touched.
 * Returns the exit code.
 */
export async function main(argv, { env = process.env, out = console.log, err = console.error, deps = {} } = {}) {
  const [command, ...rest] = argv;
  if (command === 'personas') {
    for (const p of listPersonas()) out(`${p.id.padEnd(11)} ${p.name} - ${p.description}`);
    return 0;
  }
  if (command !== 'run') {
    (command ? err : out)(USAGE);
    return command && command !== 'help' && command !== '--help' ? 2 : 0;
  }
  let args;
  try {
    args = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        persona: { type: 'string', default: 'novice' },
        task: { type: 'string' },
        out: { type: 'string', default: 'usertwin-report' },
        'max-steps': { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        headed: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    });
    const [url] = args.positionals;
    if (!url || !/^https?:\/\//.test(url)) throw new Error('A start URL (http:// or https://) is required.');
    if (!args.values.task) throw new Error('--task is required, e.g. --task "sign up for a free account".');
    const persona = getPersona(args.values.persona);
    if (!persona) throw new Error(`Unknown persona "${args.values.persona}". Run: usertwin personas`);

    const config = loadConfig(env, {
      maxSteps: args.values['max-steps'],
      model: args.values.model,
      baseUrl: args.values['base-url'],
    });
    const llm = deps.llm ?? createLlm(config);
    const driver = await (deps.createDriver ?? createPlaywrightDriver)({ headless: !args.values.headed });
    let result;
    try {
      result = await runAgent({ driver, llm, persona, task: args.values.task, url, maxSteps: config.maxSteps });
    } finally {
      await driver.close?.();
    }
    const session = { url, persona, task: args.values.task, outcome: result.outcome, events: result.events };
    const analysis = analyze(result.events, result.outcome);
    const dir = resolve(args.values.out);
    mkdirSync(dir, { recursive: true });
    const htmlPath = join(dir, 'report.html');
    writeFileSync(htmlPath, renderReport(session, analysis));
    const summary = {
      url, persona: persona.id, task: args.values.task, outcome: result.outcome, steps: result.events.length,
      problems: analysis.ranked.map(({ kind, score, message, url: u, steps }) => ({ kind, score, message, url: u, steps })),
      report: htmlPath,
    };
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
    if (args.values.json) out(JSON.stringify(summary, null, 2));
    else {
      out(`Outcome: ${result.outcome} after ${result.events.length} steps`);
      analysis.ranked.slice(0, 5).forEach((r, i) => out(`  ${i + 1}. [${r.kind}] ${r.message}`));
      out(`Report: ${htmlPath}`);
    }
    return exitCodeFor(result.outcome);
  } catch (e) {
    err(`usertwin: ${e.message}`);
    return 2;
  }
}
