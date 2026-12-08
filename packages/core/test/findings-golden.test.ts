import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SessionRecorder,
  buildFindings,
  getPersona,
  launchChromium,
  loadFixtureManifests,
  loadSessions,
  openPersonaSession,
  runSession,
  serveStatic,
  type Action,
  type ChatMessage,
  type Finding,
  type FixtureManifest,
  type Llm,
  type StaticServer,
} from '../src/index.js';

/**
 * Golden findings for every fixture app. A scripted model plays two personas per app, the sessions
 * are recorded for real in Chromium, and the resulting findings are compared with checked-in JSON.
 * Regenerate after an intentional change with `UPDATE_GOLDEN=1 pnpm --filter @usertwin/core test`.
 */
const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
const GOLDEN = fileURLToPath(new URL('./golden/', import.meta.url));
const FIXED_NOW = () => new Date('2026-12-01T09:00:00.000Z');
/** Dwell depends on wall-clock step durations, so it is switched off here to keep goldens stable. */
const NO_DWELL = { confusion: /(?!)/ };

const say = (a: Record<string, unknown>): Action => ({ think_aloud: 'Trying the obvious thing.', ...a }) as Action;

type Controls = Map<string, number>;
type Script = (controls: Controls, turn: number) => Action;

const SCRIPTS: Record<string, Script> = {
  'below-fold': (_c, turn) => {
    const steps: Action[] = [
      say({ action: 'scroll', direction: 'down', amount: 500 }),
      say({ action: 'scroll', direction: 'up', amount: 500 }),
      say({ action: 'scroll', direction: 'down', amount: 500 }),
      say({ action: 'scroll', direction: 'up', amount: 500 }),
    ];
    return steps[turn] ?? say({ action: 'give_up', reason: 'I never found how to invite someone' });
  },
  'disabled-button': (c, turn) =>
    turn < 3
      ? say({ action: 'click', mark: c.get('Continue') })
      : say({ action: 'give_up', reason: 'The Continue button does nothing' }),
  'late-password': (c, turn) => {
    const steps: Action[] = [
      say({ action: 'type', mark: c.get('Email'), text: 'ada@example.com' }),
      say({ action: 'type', mark: c.get('Password'), text: 'hunter2' }),
      say({ action: 'click', mark: c.get('Create account') }),
      say({ action: 'click', mark: c.get('Create account') }),
    ];
    return steps[turn] ?? say({ action: 'give_up', reason: 'The password keeps being rejected' });
  },
  'low-contrast': (c, turn) => {
    const steps: Action[] = [
      say({ action: 'type', mark: c.get('Email address'), text: 'ada@example.com' }),
      say({ action: 'wait' }),
    ];
    return steps[turn] ?? say({ action: 'give_up', reason: 'I could not read the hint under the field' });
  },
};

const PERSONAS: Record<string, [string, string]> = {
  'below-fold': ['mobile-impatient', 'novice'],
  'disabled-button': ['novice', 'skimmer'],
  'late-password': ['novice', 'skimmer'],
  'low-contrast': ['low-vision', 'novice'],
};

function policy(script: Script): Llm {
  let turn = 0;
  return {
    chat(messages: ChatMessage[]): Promise<string> {
      const user = messages[1]?.content;
      const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : String(user);
      const controls: Controls = new Map();
      for (const m of text.matchAll(/^\[(\d+)\] \w+ "([^"]*)"/gm)) controls.set(m[2] ?? '', Number(m[1]));
      return Promise.resolve(JSON.stringify(script(controls, turn++)));
    },
  };
}

let server: StaticServer;
let browser: Browser;
let manifests: FixtureManifest[];
beforeAll(async () => {
  server = await serveStatic(APPS);
  browser = await launchChromium();
  manifests = await loadFixtureManifests(APPS);
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

async function findingsFor(manifest: FixtureManifest): Promise<Finding[]> {
  const dir = await mkdtemp(join(tmpdir(), `usertwin-golden-${manifest.app}-`));
  try {
    const script = SCRIPTS[manifest.app];
    const personas = PERSONAS[manifest.app];
    if (!script || !personas) throw new Error(`no scripted run for fixture app "${manifest.app}"`);
    for (const personaId of personas) {
      const persona = getPersona(personaId);
      const startUrl = `${server.url}/${manifest.app}/`;
      const env = await openPersonaSession(browser, persona);
      try {
        const recorder = await SessionRecorder.start(dir, {
          task: manifest.task,
          startUrl,
          persona: persona.id,
          id: `${persona.id}-golden`,
          now: FIXED_NOW,
        });
        await runSession({ page: env.page, llm: policy(script), persona, task: manifest.task, startUrl, recorder, maxSteps: 12, now: FIXED_NOW });
      } finally {
        await env.close();
      }
    }
    const ss = await loadSessions(dir);
    return buildFindings(ss, NO_DWELL);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Remove everything that varies between machines: the server port. */
function normalise(findings: Finding[], origin: string): unknown {
  return JSON.parse(JSON.stringify(findings).split(origin).join('http://app')) as unknown;
}

describe('golden findings for the fixture apps', () => {
  it('has a scripted run for every fixture app', () => {
    expect(manifests.map((m) => m.app).sort()).toEqual(Object.keys(SCRIPTS).sort());
  });

  for (const app of Object.keys(SCRIPTS)) {
    describe(app, () => {
      let findings: Finding[] = [];
      let manifest: FixtureManifest;
      beforeAll(async () => {
        const found = manifests.find((m) => m.app === app);
        if (!found) throw new Error(`missing fixture ${app}`);
        manifest = found;
        findings = await findingsFor(manifest);
      }, 60_000);

      it('detects every declared flaw', () => {
        expect(findings.length).toBeGreaterThan(0);
        for (const flaw of manifest.flaws) {
          const kinds = new Set(findings.flatMap((f) => f.signalKinds.map((k) => k as string)));
          const signals = flaw.expectedSignals.filter((s) => s !== 'dwell').map((s) => s.replace(/-/g, '_'));
          const rule = flaw.axeRule;
          const byRule = rule !== undefined && findings.some((f) => f.a11y.some((a) => a.ruleId === rule));
          const bySignals = signals.length > 0 && signals.every((s) => kinds.has(s));
          expect(bySignals || byRule, `flaw ${flaw.id} not detected (signals seen: ${[...kinds].join(', ')})`).toBe(true);
        }
      });

      it('matches the golden findings JSON', async () => {
        const actual = `${JSON.stringify(normalise(findings, server.url), null, 2)}\n`;
        const file = join(GOLDEN, `${app}.findings.json`);
        if (process.env.UPDATE_GOLDEN === '1') await writeFile(file, actual);
        expect(actual).toBe(await readFile(file, 'utf8'));
      });
    });
  }
});
