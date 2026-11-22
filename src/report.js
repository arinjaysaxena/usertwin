// Self-contained HTML report: replay timeline, confusion heatmap, ranked problems.
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function heatmapOverlay(heatmap) {
  if (!heatmap.max) return '';
  return heatmap.cells
    .map((c) => {
      const a = (0.15 + 0.6 * (c.weight / heatmap.max)).toFixed(2);
      const l = ((c.col * heatmap.cellW) / (heatmap.cols * heatmap.cellW)) * 100;
      const t = ((c.row * heatmap.cellH) / (heatmap.rows * heatmap.cellH)) * 100;
      return `<i class="hot" style="left:${l.toFixed(2)}%;top:${t.toFixed(2)}%;width:${(100 / heatmap.cols).toFixed(2)}%;height:${(100 / heatmap.rows).toFixed(2)}%;opacity:${a}"></i>`;
    })
    .join('');
}

function stepCard(e, problems) {
  const bad = problems.filter((p) => p.step === e.step);
  const act = e.action.type + (e.target ? ` "${e.target.text || e.target.tag}"` : '') + (e.action.text ? ` = "${e.action.text}"` : '');
  const marker = e.point ? `<i class="pt" style="left:${(e.point.x / 1280) * 100}%;top:${(e.point.y / 800) * 100}%"></i>` : '';
  return `<article class="step${bad.length ? ' bad' : ''}" id="step-${e.step}">
  <h3>Step ${e.step} <small>${esc(e.title || e.url)}</small></h3>
  <div class="shot">${e.screenshot ? `<img alt="screenshot at step ${e.step}" src="data:image/png;base64,${e.screenshot}">` : ''}${marker}</div>
  <p class="thought">&ldquo;${esc(e.thought) || '...'}&rdquo;${typeof e.confidence === 'number' ? ` <small>confidence ${e.confidence}</small>` : ''}</p>
  <p class="act">&rarr; ${esc(act)}${e.pageChanged ? '' : ' <em>(nothing changed)</em>'}</p>
  ${bad.map((p) => `<p class="flag">${esc(p.kind)}: ${esc(p.message)}</p>`).join('')}
</article>`;
}

/** Render the report. session: { url, persona, task, outcome, events }, analysis: from analyze(). */
export function renderReport(session, analysis) {
  const { events, outcome } = session;
  const { ranked, findings, heatmap } = analysis;
  const heroEvent = events.find((e) => e.screenshot);
  const list = ranked.length
    ? ranked
        .map(
          (r, i) => `<li><b>#${i + 1} ${esc(r.kind)}</b> <span class="score">score ${r.score}</span>
  <div>${esc(r.message)}</div><small>${esc(r.url)} &middot; step${r.steps.length > 1 ? 's' : ''} ${r.steps.join(', ')}${r.count > 1 ? ` &middot; ${r.count}&times;` : ''}</small></li>`,
        )
        .join('\n')
    : '<li>No UX problems detected in this session.</li>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>usertwin report - ${esc(session.persona.name)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1c1f24}
main{max-width:1000px;margin:0 auto;padding:24px}
h1{margin:0 0 4px}.meta{color:#555}
.badge{display:inline-block;padding:2px 10px;border-radius:99px;background:#e3e7ee}
.badge.done{background:#cdeed6}.badge.gave_up,.badge.error{background:#f7d0d0}.badge.budget{background:#fbe6b8}
ol.problems{padding-left:20px}ol.problems li{margin:10px 0;padding:10px 14px;background:#fff;border-radius:8px}
.score{color:#a33;font-size:13px;margin-left:8px}
.hm,.shot{position:relative;line-height:0}.hm img,.shot img{width:100%;border:1px solid #ccd}
.hot{position:absolute;background:#e5322d;mix-blend-mode:multiply;pointer-events:none}
.pt{position:absolute;width:18px;height:18px;margin:-9px;border:3px solid #e5322d;border-radius:50%;background:#e5322d44}
.timeline{display:grid;gap:16px}.step{background:#fff;border-radius:8px;padding:12px 16px}
.step.bad{outline:2px solid #e5322d55}.step h3{margin:0 0 8px}.step small{color:#666;font-weight:400}
.thought{font-style:italic}.flag{color:#a33;margin:4px 0}
</style></head><body><main>
<h1>usertwin report</h1>
<p class="meta">${esc(session.url)} &middot; persona <b>${esc(session.persona.name)}</b> &middot; task: ${esc(session.task)}<br>
Outcome: <span class="badge ${esc(outcome)}">${esc(outcome)}</span> &middot; ${events.length} steps &middot; ${findings.length} raw findings</p>
<h2>Ranked UX problems</h2>
<ol class="problems">
${list}
</ol>
<h2>Confusion heatmap</h2>
<div class="hm">${heroEvent ? `<img alt="first page" src="data:image/png;base64,${heroEvent.screenshot}">` : '<div style="height:300px;background:#ddd"></div>'}${heatmapOverlay(heatmap)}</div>
<h2>Replay timeline</h2>
<section class="timeline">
${events.map((e) => stepCard(e, findings)).join('\n')}
</section>
</main></body></html>
`;
}
