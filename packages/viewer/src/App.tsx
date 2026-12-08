import { useMemo, useState } from 'react';
import { summarize, type ReportData } from './data.js';
import { SessionDetail } from './SessionDetail.js';
import { SessionList } from './SessionList.js';

export function App({ data, assets }: { data: ReportData; assets?: Readonly<Record<string, string>> }) {
  const summaries = useMemo(() => data.sessions.map(summarize), [data.sessions]);
  const [selected, setSelected] = useState<string | undefined>(summaries[0]?.id);
  const current = data.sessions.find((s) => s.id === selected);
  return (
    <main>
      <h1>usertwin report</h1>
      {data.rejected.length > 0 && (
        <p role="alert">
          {String(data.rejected.length)} session file(s) could not be read: {data.rejected.map((r) => `#${String(r.index)} (${r.reason})`).join(', ')}
        </p>
      )}
      <SessionList sessions={summaries} selected={selected} onSelect={setSelected} />
      {current !== undefined && <SessionDetail key={current.id} session={current} {...(assets ? { assets } : {})} />}
    </main>
  );
}
