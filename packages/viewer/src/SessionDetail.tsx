import { useEffect, useMemo, useState } from 'react';
import type { Trajectory } from '@usertwin/core/schema';
import { describeAction, screenshotSrc } from './data.js';
import { clickPoints, cursorPath, inViewport } from './geometry.js';
import { StepOverlay } from './StepOverlay.js';
import { urlPattern } from '@usertwin/core/schema';

type Step = Trajectory['steps'][number];

export interface SessionDetailProps {
  session: Trajectory;
  assets?: Readonly<Record<string, string>>;
  screenshotBase?: string;
  /** Step to show first, e.g. when arriving from a finding. */
  initialStep?: number;
  /** All sessions in the report: the click heatmap pools clicks from every one of them. */
  allSessions?: readonly Trajectory[];
}

const PLAY_INTERVAL_MS = 900;

const EFFECT_LABEL: Record<NonNullable<Step['effect']>['kind'], string> = {
  navigation: 'navigated',
  validation: 'validation message',
  'dom-change': 'page changed',
  input: 'input changed',
  network: 'network request',
  scroll: 'scrolled',
  none: 'nothing happened',
};

function effectLabel(step: Step): string {
  return step.effect ? EFFECT_LABEL[step.effect.kind] : 'no effect recorded';
}

export function SessionDetail({ session, assets, screenshotBase, initialStep, allSessions }: SessionDetailProps) {
  const [index, setIndex] = useState(() => {
    const found = session.steps.findIndex((s) => s.index === initialStep);
    return found < 0 ? 0 : found;
  });
  const [showPath, setShowPath] = useState(true);
  const [showHeat, setShowHeat] = useState(false);
  const [playing, setPlaying] = useState(false);
  const step = session.steps[Math.min(index, session.steps.length - 1)];
  const last = session.steps.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setIndex((i) => Math.min(i + 1, last));
    }, PLAY_INTERVAL_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [playing, index, last]);

  const path = useMemo(() => (step ? cursorPath(session, step.index) : []), [session, step]);
  const heat = useMemo(
    () => (step && showHeat ? inViewport(clickPoints(allSessions ?? [session], urlPattern(step.url)), step.viewport, step.scrollY) : []),
    [allSessions, session, step, showHeat],
  );
  return (
    <section aria-label={`Session ${session.id}`}>
      <h2>{session.task}</h2>
      <p>
        {session.persona} · {session.status.replace('_', ' ')}
        {session.endReason ? ` · ${session.endReason}` : ''}
      </p>
      {step === undefined ? (
        <p role="status">This session recorded no steps.</p>
      ) : (
        <div className="session-body">
          <ol aria-label="Steps">
            {session.steps.map((s, i) => (
              <li key={s.index}>
                <button
                  type="button"
                  aria-current={s === step ? 'step' : undefined}
                  className={s.effect?.kind === 'none' && s.action.action === 'click' ? 'step dead' : 'step'}
                  onClick={() => {
                    setIndex(i);
                  }}
                >
                  {String(s.index + 1)}. {describeAction(s)} <small>({effectLabel(s)})</small>
                </button>
              </li>
            ))}
          </ol>
          <article aria-label={`Step ${String(step.index + 1)}`}>
            <div className="controls">
              <button
                type="button"
                aria-pressed={playing}
                onClick={() => {
                  if (!playing && index >= last) setIndex(0);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? 'Pause' : 'Play session'}
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={showPath}
                  onChange={(e) => {
                    setShowPath(e.target.checked);
                  }}
                />{' '}
                Cursor path
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showHeat}
                  onChange={(e) => {
                    setShowHeat(e.target.checked);
                  }}
                />{' '}
                Click heatmap (dead clicks in red)
              </label>
            </div>
            <div style={{ position: 'relative', maxWidth: step.viewport.width }}>
              <img
                alt={`Screenshot of ${step.title || step.url} with numbered marks on interactive elements`}
                src={screenshotSrc(step.screenshot, assets, screenshotBase)}
                width={step.viewport.width}
                height={step.viewport.height}
                style={{ maxWidth: '100%', height: 'auto', display: 'block' }}
              />
              <StepOverlay viewport={step.viewport} scrollY={step.scrollY} path={path} heat={heat} showPath={showPath} showHeat={showHeat} />
            </div>
            <blockquote aria-label="Think-aloud">{step.action.think_aloud}</blockquote>
            <dl>
              <dt>Action</dt>
              <dd>{describeAction(step)}</dd>
              <dt>Result</dt>
              <dd>{step.outcome.ok ? step.outcome.detail : `Could not be done: ${step.outcome.detail}`}</dd>
              <dt>Effect</dt>
              <dd>{effectLabel(step)}</dd>
              {step.effect !== undefined && step.effect.messages.length > 0 && (
                <>
                  <dt>Messages on screen</dt>
                  <dd>{step.effect.messages.join(' · ')}</dd>
                </>
              )}
              <dt>Page</dt>
              <dd>{step.url}</dd>
            </dl>
            <details>
              <summary>{String(step.marks.length)} marked elements</summary>
              <ul>
                {step.marks.map((m) => (
                  <li key={m.mark}>
                    [{String(m.mark)}] {m.role} “{m.name}”{m.state.disabled ? ' (disabled)' : ''}
                  </li>
                ))}
              </ul>
            </details>
          </article>
        </div>
      )}
    </section>
  );
}
