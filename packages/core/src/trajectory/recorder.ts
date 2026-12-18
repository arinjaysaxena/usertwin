import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { PageA11y } from '../a11y/schema.js';
import { trajectorySchema, TRAJECTORY_VERSION, type Journey, type SessionStatus, type Trajectory, type TrajectoryStep } from './schema.js';

/** Default location of recorded sessions, relative to the project being tested. */
export const DEFAULT_SESSIONS_DIR = '.usertwin/sessions';

export interface SessionInit {
  task: string;
  startUrl: string;
  persona: string;
  /** The persona uses a touch screen. */
  touch?: boolean;
  /** Set when this session is one task of a multi-task journey. */
  journey?: Journey;
  /** Session id; generated from the persona and a random suffix when omitted. */
  id?: string;
  now?: () => Date;
}

export type StepInput = Omit<TrajectoryStep, 'index' | 'screenshot'> & { screenshot: Buffer };

export function newSessionId(persona: string, random: () => string = () => randomBytes(3).toString('hex')): string {
  const safe = persona.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'session';
  return `${safe}-${random()}`;
}

async function writeAtomic(path: string, data: string | Buffer): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

/**
 * Writes one session as `<dir>/<id>.json` plus `<dir>/<id>/step-NNN.png`. The JSON is rewritten
 * atomically after every step, so a crashed or interrupted run still leaves a valid, loadable trajectory.
 */
export class SessionRecorder {
  private readonly trajectory: Trajectory;
  private readonly now: () => Date;

  private constructor(
    private readonly dir: string,
    init: SessionInit,
  ) {
    this.now = init.now ?? (() => new Date());
    this.trajectory = {
      version: TRAJECTORY_VERSION,
      id: init.id ?? newSessionId(init.persona),
      task: init.task,
      startUrl: init.startUrl,
      persona: init.persona,
      ...(init.touch === undefined ? {} : { touch: init.touch }),
      ...(init.journey ? { journey: init.journey } : {}),
      startedAt: this.now().toISOString(),
      status: 'running',
      steps: [],
    };
  }

  static async start(dir: string, init: SessionInit): Promise<SessionRecorder> {
    const recorder = new SessionRecorder(dir, init);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(recorder.id)) throw new Error(`invalid session id: ${recorder.id}`);
    await mkdir(join(dir, recorder.id), { recursive: true });
    await recorder.flush();
    return recorder;
  }

  get id(): string {
    return this.trajectory.id;
  }

  get stepCount(): number {
    return this.trajectory.steps.length;
  }

  get snapshot(): Readonly<Trajectory> {
    return this.trajectory;
  }

  async recordStep(input: StepInput): Promise<TrajectoryStep> {
    const index = this.trajectory.steps.length;
    const screenshot = `${this.id}/step-${String(index).padStart(3, '0')}.png`;
    await writeAtomic(join(this.dir, screenshot), input.screenshot);
    const step: TrajectoryStep = { ...input, index, screenshot };
    this.trajectory.steps.push(step);
    await this.flush();
    return step;
  }

  /** Whether an accessibility audit is already stored for this page URL. */
  hasA11y(url: string): boolean {
    return this.trajectory.a11y?.some((p) => p.url === url) ?? false;
  }

  /** Store the axe-core result for a page, replacing an earlier audit of the same URL. */
  async recordA11y(page: PageA11y): Promise<void> {
    const others = (this.trajectory.a11y ?? []).filter((p) => p.url !== page.url);
    this.trajectory.a11y = [...others, page];
    await this.flush();
  }

  /** Close the session. Calling it twice keeps the first outcome. */
  async finish(status: Exclude<SessionStatus, 'running'>, endReason?: string): Promise<Trajectory> {
    if (this.trajectory.status === 'running') {
      this.trajectory.status = status;
      this.trajectory.finishedAt = this.now().toISOString();
      if (endReason !== undefined) this.trajectory.endReason = endReason;
      await this.flush();
    }
    return this.trajectory;
  }

  private async flush(): Promise<void> {
    const parsed = trajectorySchema.parse(this.trajectory);
    await writeAtomic(join(this.dir, `${this.id}.json`), `${JSON.stringify(parsed, null, 2)}\n`);
  }
}

export class TrajectoryError extends Error {
  override readonly name = 'TrajectoryError';
}

export async function loadTrajectory(file: string): Promise<Trajectory> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new TrajectoryError(`cannot read session ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new TrajectoryError(`session ${file} is not valid JSON`);
  }
  const parsed = trajectorySchema.safeParse(json);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'session'}: ${i.message}`)
      .join('; ');
    throw new TrajectoryError(`session ${file} is not a version ${String(TRAJECTORY_VERSION)} trajectory (${detail})`);
  }
  return parsed.data;
}

/** Load every session in a directory, oldest first. Unreadable files are reported, not skipped silently. */
export async function loadSessions(dir: string): Promise<Trajectory[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const sessions = await Promise.all(names.map((n) => loadTrajectory(join(dir, n))));
  return sessions.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

/** Absolute path of a step's screenshot. */
export function screenshotPath(dir: string, step: Pick<TrajectoryStep, 'screenshot'>): string {
  return join(dir, step.screenshot);
}
