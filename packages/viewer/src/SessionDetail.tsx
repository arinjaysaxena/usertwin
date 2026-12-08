import { useState } from 'react';
import type { Trajectory } from '@usertwin/core/schema';
import { describeAction, screenshotSrc } from './data.js';

type Step = Trajectory['steps'][number];

export interface SessionDetailProps {
  session: Trajectory;
  assets?: Readonly<Record<string, string>>;
  screenshotBase?: string;
}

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

export function SessionDetail({ session, assets, screenshotBase }: SessionDetailProps) {
  const [index, setIndex] = useState(0);
  const step = session.steps[Math.min(index, session.steps.length - 1)];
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
            <img
              alt={`Screenshot of ${step.title || step.url} with numbered marks on interactive elements`}
              src={screenshotSrc(step.screenshot, assets, screenshotBase)}
              width={step.viewport.width}
              height={step.viewport.height}
              style={{ maxWidth: '100%', height: 'auto' }}
            />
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
