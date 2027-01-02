# usertwin

> Send synthetic first-time users through your web app and get a ranked list of the UX problems they hit, backed by objective friction signals.

You give usertwin a URL, one or more personas and a task ("complete the checkout"). A vision-capable model drives a real Chromium through Playwright and thinks aloud at every step. usertwin then decides *what each action actually did* (navigation, DOM change, validation message, or nothing) and computes friction signals from that, rather than asking the model for its opinion. The result is a single offline HTML report, a findings file you can diff between releases, and sessions you can replay without any model.

![A usertwin report: findings ranked by severity, persona comparison and a step-by-step replay](docs/report.png)

*The screenshot is a report for the `disabled-button` fixture app in `test/apps/`, played by a scripted policy (no model) so it can be reproduced offline; with a real model the think-aloud text and steps differ.*

## Install

Requires Node 20+ and a Playwright browser (Chromium by default; Firefox and WebKit via `--browser`).

```sh
git clone https://github.com/arinjaysaxena/usertwin && cd usertwin
corepack enable && pnpm install && pnpm build
pnpm exec playwright install chromium
alias usertwin="node $PWD/packages/cli/dist/bin.js"
```

Model access is provider-neutral: any OpenAI-compatible chat-completions endpoint that accepts image input. The default is a local Ollama:

```sh
ollama pull llava          # default model, http://localhost:11434/v1
# or point at any compatible endpoint
export USERTWIN_BASE_URL=https://your-endpoint/v1 USERTWIN_MODEL=<vision-model> USERTWIN_API_KEY=...
```

## Quick start

```sh
usertwin run https://staging.example.com --task "sign up for a free account" --personas novice,low-vision --runs 2
```

This prints a cost estimate, runs each persona, and writes:

- `.usertwin/sessions/<id>.json` plus one screenshot per step (the trajectories),
- `.usertwin/report.html`, a self-contained report that opens offline.

Preview the plan and estimate without launching a browser or calling a model: add `--dry-run`.

## CLI reference

| Command | Purpose |
|---|---|
| `usertwin personas` | List the built-in personas |
| `usertwin persona new "<description>"` | Author a persona from a short description with your model; validated before it is written |
| `usertwin persona check <file>...` | Validate persona JSON files |
| `usertwin run <url> --task "<text>" [--task ...]` | Run personas against a URL and record sessions; several tasks form a journey |
| `usertwin compare <urlA> <urlB> --task "<text>"` | Run the same personas and tasks on two designs and set completion, steps, friction signals and findings side by side (A/B); output in `.usertwin/compare/` |
| `usertwin report` | Rebuild the HTML report from recorded sessions |
| `usertwin findings` | Group friction across sessions into a findings file |
| `usertwin diff <baseline.json> <current.json>` | Compare two findings files |
| `usertwin issues --repo <owner/name>` | File a GitHub issue per finding (token in `GITHUB_TOKEN`; `--dry-run` to preview; `--screenshot-base-url` to embed screenshots) |
| `usertwin replay <session-id\|file>` | Re-execute a recorded session without a model |

`persona new` options: `--id`, `--out persona.json`, `--model`, `--base-url`, `--json`. A persona file holds one persona or an array; use it with `run --persona-file persona.json` (repeatable). Without `--personas`, the personas from the files are the panel; ids from files can also be mixed into `--personas`.
`run` options: `--personas novice,skimmer,...`, `--persona-file <file>`, `--runs <n>` per persona, `--out .usertwin/sessions`, `--max-steps 25`, `--max-sessions 30`, `--max-tokens <n>`, `--concurrency <n>`, `--storage-state <file>`, `--dry-run`, `--junit <file>` (write a JUnit XML report with one test case per session, failed when the persona did not complete the task, plus one failed case when `--max-tokens` or a failed journey task left sessions unrun, so CI test-result views show the run), `--summary <file>` (append a Markdown section with a row per session, e.g. `--summary "$GITHUB_STEP_SUMMARY"`; both are rejected with `--dry-run` and on `compare`), `--model`, `--base-url`, `--browser chromium|firefox|webkit`, `--headed`, `--json`.
`compare` options: those of `run`, plus `--junit <file>` (a JUnit XML report with one test case per session on each design, tagged `[A]` and `[B]`, and with `--fail-if-worse` a case that fails when the candidate is worse), `--summary <file>` (append the comparison as Markdown, e.g. to `$GITHUB_STEP_SUMMARY`) and `--fail-if-worse` (exit 1 when A, the first URL and the baseline, did better than B, the candidate; a tie or a better B passes). `--out` defaults to `.usertwin/compare`.
`report` options: `--sessions`, `--out .usertwin/report.html`, `--json`.
`findings` options: `--sessions`, `--out .usertwin/findings.json`, `--fail-on HIGH|MEDIUM|LOW` (exit 1 when a finding of at least that severity exists, a baseline-free CI gate), `--ignore <file>` (finding ids you have accepted, one per line with an optional `# reason`; default `.usertwinignore`; they are left out of the file, the gate and `issues`), `--annotations` (print each finding as a GitHub Actions annotation: HIGH an error, MEDIUM a warning, LOW a notice; not with `--json`), `--summary <file>` (append the findings as a Markdown section, e.g. `--summary "$GITHUB_STEP_SUMMARY"` for the job summary page), `--sarif <file>` (also write a SARIF 2.1.0 log, one result per finding with a logical location, for code-scanning upload; HIGH is an error, MEDIUM a warning, LOW a note), `--junit <file>` (also write a JUnit XML report: one test case per finding, failed when at or above `--fail-on`, or every finding without it, so CI test-result views list them), `--json`.
`diff` options: `--tolerance 0` (completion-rate drop allowed, 0 to 1), `--ignore <file>` (accepted finding ids, dropped from both files before comparing; `.usertwinignore` is used when present), `--annotations` (print each new or worse finding, and a falling completion rate, as a GitHub Actions annotation: HIGH an error, MEDIUM a warning, LOW a notice; not with `--json`), `--summary <file>` (append the diff as a Markdown table, e.g. to `$GITHUB_STEP_SUMMARY`), `--junit <file>` (write a JUnit XML report: new findings, escalations and a falling completion rate fail, everything else passes), `--sarif <file>` (write a SARIF 2.1.0 log with a `baselineState` per finding: `new`, `updated`, `absent` for resolved, `unchanged`), `--json`.
`replay` options: `--junit <file>` (JUnit XML report, failed on divergence), `--annotations` (print a diverged replay as a GitHub Actions error annotation naming the step and the reason; not with `--json`), `--summary <file>` (append a Markdown section, e.g. to `$GITHUB_STEP_SUMMARY`), `--storage-state <file>`, `--sessions`, `--url <base-url>` (replay against another deployment), `--out .usertwin/replays`, `--headed`, `--json`.

Environment: `USERTWIN_BASE_URL`, `USERTWIN_MODEL`, `USERTWIN_API_KEY`, `USERTWIN_MAX_STEPS`, `USERTWIN_MAX_SESSIONS`, `USERTWIN_LLM_RETRIES` (extra attempts after a transient model failure; default 3, `0` to turn off), `USERTWIN_LLM_TIMEOUT_MS` (longest a single model request may take; default 120000), `USERTWIN_BROWSER` (`chromium`, `firefox` or `webkit`; the `--browser` flag wins), `USERTWIN_BROWSER_PATH` (use a system browser; `USERTWIN_CHROMIUM_PATH` still works for Chromium), and `USERTWIN_PRICE_INPUT` / `USERTWIN_PRICE_OUTPUT` (cost per million tokens, used for the cost estimate; leave unset for a local model).

**Journeys.** Repeat `--task` to chain tasks: `usertwin run https://app.example.com --task "sign up" --task "invite a teammate"`. Each persona does the tasks in order in one browser, so cookies, storage and the current page carry over, and the model is told what it already finished. Every task is still its own recorded session (with a `journey` id, position and length), so reports, findings and signals work per task. A journey stops at the first task that is not completed; the tasks after it are reported as not run and the exit code is `1`. `--max-sessions` counts journeys, and the cost estimate multiplies by the number of tasks. A later task of a journey cannot be replayed on its own, because it starts from state its earlier tasks created; replay the first task. In the Action, put one task per line in `task`.

**Signed-in flows.** Log in once with Playwright (`await context.storageState({ path: 'auth.json' })`), then pass `--storage-state auth.json` to `run`, `compare` or `replay`: every session starts with those cookies and local storage. Keep the file out of git; it grants access like a password. Session storage and in-memory tokens are not part of a storage state, so apps that keep the login only there need a different approach.

**Budgets and cost.** Before a run, usertwin prints a worst-case estimate (sessions x steps x tokens per step) and a cost when prices are set. `--max-tokens` stops starting new sessions once estimated usage reaches the limit. Token counts are estimates (about 4 characters per token plus a fixed cost per screenshot), good for budgeting, not for billing.

**Exit codes.** `0` every session completed the task (`replay`: reproduced); `1` at least one did not (`replay`: diverged; `diff`: a new HIGH finding or a lower completion rate; `run`: also when `--max-tokens` stopped it early); `2` usage or runtime error. That makes every command usable as a CI gate.

## Personas

| id | who |
|---|---|
| `novice` | Nervous first-timer, reads labels literally, avoids anything that sounds irreversible |
| `skimmer` | Impatient and tech-comfortable, clicks the first plausible big button |
| `low-vision` | Large text, relies on contrast and visible focus; small or low-contrast targets are easy to miss |
| `mobile-impatient` | One-handed phone user on a slow connection, expects everything near the top |

Chromium throttles the network through the DevTools protocol; Firefox and WebKit have no such hook, so usertwin delays each response by the profile's latency and transfer time instead (coarser, same effect on page loads). Firefox has no mobile emulation mode, so phone personas there get touch and the viewport but not `isMobile`.

Personas change the viewport, touch input, network throttling, how blurry the screenshot is, and the step budget before giving up.

A custom persona can also carry system settings in an optional `preferences` object, which the page sees as media features: `"preferences": { "colorScheme": "dark", "reducedMotion": true, "highContrast": true, "zoom": 2, "keyboardOnly": true }` sets `prefers-color-scheme: dark`, `prefers-reduced-motion: reduce`, `forced-colors: active` (Windows high contrast; not emulated on WebKit) and a browser zoom of 200 %: `zoom` (1 to 5) lays the page out in `viewport / zoom` CSS pixels at `zoom` times the pixel density, as a person who zoomed in sees it, so content that does not reflow (horizontal scrolling, clipped or overlapping text, controls pushed off screen) shows up, and the persona is told its browser is zoomed. Screenshots keep their pixel size; a zoom that would leave the layout narrower than 240 CSS pixels is rejected for authored personas. `keyboardOnly: true` takes the mouse and touch screen away: every click, type and select moves focus from the top of the page with the Tab key (the step records how many presses it took) and activates with Enter or Space, so a control built from a `div` with a click handler, a disabled control or one behind a focus trap is reported as out of reach, which a pointer-driven session would never notice; scrolling still uses the wheel, and a keyboard-only persona cannot have a touch device. Every field is optional and unset ones keep the browser default, so dark-mode contrast bugs, animations that ignore reduced motion and broken forced-colors styling show up in the sessions of that persona. `persona new` sets them only when the description implies them.

## GitHub Action

Run personas against a preview deployment on every pull request, diff against a stored baseline and get a sticky comment:

```yaml
- uses: arinjaysaxena/usertwin@v1.0.0
  with:
    url: ${{ steps.deploy.outputs.preview-url }}
    task: sign up for a free account
    personas: novice,low-vision
    baseline: .usertwin/baseline.json   # create with: usertwin findings
    fail-on-new-high: 'true'
    base-url: ${{ vars.USERTWIN_BASE_URL }}
    model: ${{ vars.USERTWIN_MODEL }}
    api-key: ${{ secrets.USERTWIN_API_KEY }}
```

Outputs: `regression`, `new-high`, `findings-file`. Inputs: `url`, `task`, `personas`, `runs`, `max-steps`, `concurrency`, `browser`, `storage-state`, `baseline`, `fail-on-new-high`, `model`, `base-url`, `api-key`, `github-token`, `out`.

## How it works

1. **Observe.** Interactive elements get numbered boxes drawn on a screenshot, plus an accessibility snapshot.
2. **Think.** The model replies with one zod-validated action (`click`, `type`, `select`, `scroll`, `back`, `wait`, `done`, `give_up`) and a think-aloud string. Invalid output is retried once, then the session is recorded as an agent error, never silently skipped.
3. **Act.** The action runs as real pointer and keyboard events.
4. **Judge the effect.** A MutationObserver, navigation and network monitors and a perceptual screenshot hash classify what the action did, including *nothing*.
5. **Detect friction.** Computed, not asked: dead click, rage click, backtrack, loop, scroll thrash, repeated error, dwell, field retyped, control without an accessible name, no visible keyboard focus, text with too little contrast, link text that says nothing or is shared with a link that goes elsewhere, clickable element with no role, button whose name other buttons share or that says nothing about what it does, field whose name other fields share, checkbox, radio button or switch whose name other choices share, checkbox, radio button or switch whose name says nothing about what it selects, link or button named after an image file, link named with a web address, link or button named with symbols only, link or button whose name is a whole paragraph, link whose name is cut off with an ellipsis, link or button whose name is spelled out letter by letter, link or button whose name repeats the same words, link or button whose name is a whole sentence in capitals, locked field that is edited anyway, checkbox or switch flipped three times, toggle that does not change when clicked, link that goes nowhere (`#` or `javascript:`), link to a PDF, Office or ZIP file that does not say so, link that opens a new window without saying so, tap target too small for touch, click on a disabled control, button that does nothing while required fields are empty, field that stays invalid after repeated entries without saying why, required field that nothing marked as required until a click failed, text that was typed into a field and then vanished, field that keeps different text than was typed, dropdown that goes back to its old value after a choice, field whose name does not say what to enter, page whose title is empty or generic, pages that share one title, give-up.
6. **Find.** Elements are fingerprinted (role, accessible name, stable selector, URL pattern) so the same problem groups across sessions and personas. Severity combines frequency, signal weight and task impact; axe-core results are correlated with findings; each finding links to its evidence steps and persona quotes.
7. **Replay and regress.** Recorded sessions replay by fingerprint without a model, and `diff` reports new, resolved and worse findings between two runs.

The report has a session list, step timeline with set-of-marks screenshots, an animated cursor path, a click heatmap (dead clicks in red), a findings panel and a persona comparison table.

## Development

```sh
pnpm install && pnpm build && pnpm typecheck && pnpm lint && pnpm test
```

Tests use the fixture apps in `test/apps/` (deliberate UX flaws, served locally) and a scripted fake model, so they need no network or API key. Playwright Chromium must be available (`pnpm exec playwright install chromium`, or set `USERTWIN_CHROMIUM_PATH`).

## Known limitations

- Firefox and WebKit are supported through `--browser` but verified only by the CI `engines` job; Chromium is the default and the best exercised engine.
- Model requests that fail with a network error, a timeout or a 408/425/429/5xx status are retried with backoff (honouring `Retry-After`); other errors, and a reply that is not a valid action, are not retried beyond the agent's own one-retry repair.
- The opt-in real-model end-to-end suite (`pnpm e2e:model`) is not part of v1; the default tests use a scripted model.
- Token and cost figures are estimates.
- No real login credentials: personas operate on public flows or test accounts you provide in the task.

## Roadmap

See [PLAN.md](PLAN.md).

## License

MIT
