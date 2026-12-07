import { useMemo, useState } from 'react';
import { summarize, type ReportData } from './data.js';
import { SessionList } from './SessionList.js';

export function App({ data }: { data: ReportData }) {
  const summaries = useMemo(() => data.sessions.map(summarize), [data.sessions]);
  const [selected, setSelected] = useState<string | undefined>(summaries[0]?.id);
  return (
    <main>
      <h1>usertwin report</h1>
      {data.rejected.length > 0 && (
        <p role="alert">
          {String(data.rejected.length)} session file(s) could not be read: {data.rejected.map((r) => `#${String(r.index)} (${r.reason})`).join(', ')}
        </p>
      )}
      <SessionList sessions={summaries} selected={selected} onSelect={setSelected} />
    </main>
  );
}
