import type { SessionSummary } from './data.js';

export interface SessionListProps {
  sessions: SessionSummary[];
  selected: string | undefined;
  onSelect: (id: string) => void;
}

const STATUS_LABEL: Record<SessionSummary['status'], string> = {
  running: 'running',
  done: 'completed',
  gave_up: 'gave up',
  budget: 'out of budget',
  agent_error: 'agent error',
};

export function SessionList({ sessions, selected, onSelect }: SessionListProps) {
  if (sessions.length === 0) return <p role="status">No sessions recorded.</p>;
  const completed = sessions.filter((s) => s.completed).length;
  return (
    <section aria-label="Sessions">
      <p>
        {sessions.length} sessions · {completed} completed · {sessions.length - completed} did not
      </p>
      <ul>
        {sessions.map((s) => (
          <li key={s.id}>
            <button type="button" aria-pressed={s.id === selected} onClick={() => {
                onSelect(s.id);
              }}>
              {s.id} · {s.persona} · {STATUS_LABEL[s.status]} · {s.steps} steps
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
