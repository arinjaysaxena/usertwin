import type { PersonaRow } from './geometry.js';

export function PersonaComparison({ rows }: { rows: readonly PersonaRow[] }) {
  if (rows.length < 2) return null;
  return (
    <section aria-label="Persona comparison">
      <h2>Persona comparison</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Persona</th>
            <th scope="col">Sessions</th>
            <th scope="col">Completed</th>
            <th scope="col">Avg steps</th>
            <th scope="col">Avg seconds</th>
            <th scope="col">Friction signals</th>
            <th scope="col">Dead clicks</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.persona}>
              <th scope="row">{r.persona}</th>
              <td>{r.sessions}</td>
              <td>{r.completed}</td>
              <td>{r.averageSteps.toFixed(1)}</td>
              <td>{r.averageSeconds.toFixed(1)}</td>
              <td>{r.signals}</td>
              <td>{r.deadClicks}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
