import { buildFindings, detectSignals } from '@usertwin/core/schema';
import { useMemo, useState } from 'react';
import { summarize, type ReportData } from './data.js';
import { FindingsPanel } from './FindingsPanel.js';
import { comparePersonas } from './geometry.js';
import { PersonaComparison } from './PersonaComparison.js';
import { SessionDetail } from './SessionDetail.js';
import { SessionList } from './SessionList.js';

export function App({ data, assets }: { data: ReportData; assets?: Readonly<Record<string, string>> }) {
  const summaries = useMemo(() => data.sessions.map(summarize), [data.sessions]);
  const [selected, setSelected] = useState<string | undefined>(summaries[0]?.id);
  const [focus, setFocus] = useState<{ nonce: number; step?: number }>({ nonce: 0 });
  const findings = useMemo(() => buildFindings(data.sessions), [data.sessions]);
  const personas = useMemo(() => comparePersonas(data.sessions, (s) => detectSignals(s).length), [data.sessions]);
  const current = data.sessions.find((s) => s.id === selected);
  return (
    <main>
      <h1>usertwin report</h1>
      {data.rejected.length > 0 && (
        <p role="alert">
          {String(data.rejected.length)} session file(s) could not be read: {data.rejected.map((r) => `#${String(r.index)} (${r.reason})`).join(', ')}
        </p>
      )}
      <SessionList sessions={summaries} selected={selected} onSelect={(id) => {
          setSelected(id);
          setFocus((f) => ({ nonce: f.nonce + 1 }));
        }} />
      <PersonaComparison rows={personas} />
      {data.sessions.length > 0 && (
      <FindingsPanel
        findings={findings}
        onShow={(sessionId, step) => {
          setSelected(sessionId);
          setFocus((f) => ({ nonce: f.nonce + 1, step }));
        }}
      />
      )}
      {current !== undefined && (
        <SessionDetail
          key={`${current.id}:${String(focus.nonce)}`}
          session={current}
          allSessions={data.sessions}
          {...(focus.step !== undefined ? { initialStep: focus.step } : {})}
          {...(assets ? { assets } : {})}
        />
      )}
    </main>
  );
}
