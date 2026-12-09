import type { Finding } from '@usertwin/core/schema';

export interface FindingsPanelProps {
  findings: readonly Finding[];
  onShow: (sessionId: string, step: number) => void;
}

export function FindingsPanel({ findings, onShow }: FindingsPanelProps) {
  if (findings.length === 0) return <p role="status">No friction findings.</p>;
  return (
    <section aria-label="Findings">
      <h2>Findings</h2>
      <ol>
        {findings.map((f) => (
          <li key={f.id}>
            <h3>
              <span className={`severity ${f.severity.toLowerCase()}`}>{f.severity}</span> {f.title}
            </h3>
            <p>
              {String(f.sessionsAffected)} of {String(f.sessionsTotal)} sessions affected ({String(f.sessionsFailed)} did not finish) · personas: {f.personas.join(', ')}
            </p>
            {f.quotes.map((q) => (
              <blockquote key={`${q.sessionId}:${String(q.step)}`}>
                “{q.text}” <cite>— {q.persona}</cite>
              </blockquote>
            ))}
            {f.a11y.length > 0 && (
              <ul aria-label="Accessibility violations">
                {f.a11y.map((a) => (
                  <li key={a.ruleId}>
                    {a.impact} · {a.ruleId}: {a.help}
                  </li>
                ))}
              </ul>
            )}
            <ul aria-label="Evidence">
              {f.evidence.map((e) => (
                <li key={`${e.sessionId}:${String(e.step)}:${e.signal}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onShow(e.sessionId, e.step);
                    }}
                  >
                    {e.sessionId} step {String(e.step + 1)}
                  </button>{' '}
                  {e.signal.replace('_', ' ')}: {e.detail}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
