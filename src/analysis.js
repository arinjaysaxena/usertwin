// Turn a session's event log into ranked UX findings and a confusion heatmap.

const SEVERITY = { 'give-up': 5, 'dead-end': 4, loop: 4, 'wrong-click': 3, error: 3, hesitation: 2 };
const LOW_CONFIDENCE = 0.5;

const label = (e) => (e.target ? `"${e.target.text || e.target.tag}" (${e.target.tag})` : 'an element');

/** Detect problems in one session. Returns [{ kind, step, url, key, severity, message, point, box }]. */
export function detectFindings(events, outcome) {
  const findings = [];
  const add = (kind, e, message) =>
    findings.push({
      kind,
      step: e.step,
      url: e.url,
      key: `${kind}|${e.url}|${e.target ? `${e.target.tag}:${e.target.text}` : e.action.type}`,
      severity: SEVERITY[kind],
      message,
      point: e.point ?? null,
      box: e.target?.box ?? null,
    });

  const seenStates = new Map();
  events.forEach((e, i) => {
    if (e.error && outcome === 'error' && i === events.length - 1 && !e.target) {
      add('error', e, `The simulated user could not decide what to do: ${e.error}`);
      return;
    }
    if (e.error) add('error', e, `Action on ${label(e)} failed: ${e.error}`);
    if (typeof e.confidence === 'number' && e.confidence < LOW_CONFIDENCE && e.action.type !== 'give_up') {
      add('hesitation', e, `Unsure what to do (confidence ${e.confidence}): ${e.thought}`);
    }
    if (e.action.type === 'click' && !e.error && !e.pageChanged) {
      add('wrong-click', e, `Clicking ${label(e)} changed nothing on the page.`);
    }
    if (e.action.type === 'back' && i > 0) {
      add('dead-end', e, `Went back from ${e.url}; the previous path led nowhere useful.`);
    }
    const stateKey = `${e.url}|${e.action.type}|${e.action.element ?? ''}`;
    const first = seenStates.get(stateKey);
    if (first !== undefined && e.action.type !== 'scroll' && e.action.type !== 'wait') {
      add('loop', e, `Repeated the same action on ${label(e)} (first tried at step ${first}).`);
    } else if (first === undefined) seenStates.set(stateKey, e.step);
  });

  const last = events[events.length - 1];
  if (outcome === 'gave_up' && last) {
    add('give-up', last, `Gave up: ${last.action.reason || last.thought || 'no reason given'}`);
  }
  if (outcome === 'budget' && last) {
    add('dead-end', last, `Ran out of steps without completing the task (stuck on ${last.url}).`);
  }
  return findings;
}

/** Group findings that share a key; rank by severity x occurrences. */
export function rankFindings(findings) {
  const groups = new Map();
  for (const f of findings) {
    const g = groups.get(f.key);
    if (g) {
      g.count++;
      g.steps.push(f.step);
    } else groups.set(f.key, { ...f, count: 1, steps: [f.step] });
  }
  return [...groups.values()]
    .map((g) => ({ ...g, score: g.severity * g.count }))
    .sort((a, b) => b.score - a.score || b.severity - a.severity || a.steps[0] - b.steps[0]);
}

/**
 * Bin problem coordinates into a grid. Returns { cols, rows, cellW, cellH, cells:[{col,row,weight}], max }.
 * Uses click points when known, else the centre of the target box.
 */
export function buildHeatmap(findings, { width = 1280, height = 800, cell = 80 } = {}) {
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const grid = new Map();
  for (const f of findings) {
    const p = f.point ?? (f.box ? { x: f.box.x + f.box.w / 2, y: f.box.y + f.box.h / 2 } : null);
    if (!p || p.x < 0 || p.y < 0 || p.x >= width || p.y >= height) continue;
    const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
    grid.set(key, (grid.get(key) ?? 0) + f.severity);
  }
  const cells = [...grid].map(([k, weight]) => {
    const [col, row] = k.split(',').map(Number);
    return { col, row, weight };
  });
  return { cols, rows, cellW: cell, cellH: cell, cells, max: Math.max(0, ...cells.map((c) => c.weight)) };
}

export function analyze(events, outcome, opts) {
  const findings = detectFindings(events, outcome);
  return { findings, ranked: rankFindings(findings), heatmap: buildHeatmap(findings, opts) };
}
