# Changelog

## Unreleased

### Added
- `usertwin diff --ignore <file>` drops accepted findings (the `.usertwinignore` format, read from `.usertwinignore` when present) from both findings files before comparing, so a known problem that reappears or escalates no longer fails the regression check. The summary and `--json` output report how many findings were ignored and which entries matched no finding in either file; a missing explicit ignore file exits 2.
- `usertwin replay --junit <file>` and `--summary <file>` write the replay result for CI: a JUnit XML report with one test case that fails with the divergence step and reason, and a Markdown section (reproduced or diverged, step counts, the reason) appended to a file such as `$GITHUB_STEP_SUMMARY`. Both are written whether the replay reproduces or diverges; exit codes are unchanged.
- `usertwin diff --junit <file>` and `--sarif <file>` write the regression diff for CI test views and code scanning. The JUnit report has one failing case for a falling completion rate, each new finding and each escalated finding, and passing cases for resolved, improved and unchanged findings. The SARIF 2.1.0 log gives every finding a `baselineState` (`new`, `updated` for escalations, `absent` for resolved so dashboards close them, `unchanged`) with its current severity as the level. Exit codes are unchanged.
- `usertwin diff --annotations` prints what got worse between two findings files as GitHub Actions annotations: one per new finding and per escalated finding (HIGH an error, MEDIUM a warning, LOW a notice) and an error when the completion rate fell, so a pull request shows the regression inline. Resolved and improved findings are not annotated; exit codes are unchanged; it cannot be combined with `--json`.
- `usertwin diff --summary <file>` appends the comparison as a Markdown section (verdict, completion change, one row per new, worse, resolved and improved finding) to a file, such as `$GITHUB_STEP_SUMMARY`, so a pull request run shows what regressed. Pipes, line breaks and HTML in finding titles are escaped; the exit code is unchanged.
- `usertwin findings --summary <file>` appends the findings as a Markdown section (headline counts and one table row per finding with severity, element, affected sessions, personas and signals) to a file, creating it when missing. Pointed at `$GITHUB_STEP_SUMMARY` it shows the findings on the workflow run's summary page. It appends rather than overwrites so earlier steps' summaries survive; table and HTML characters in titles and names are escaped. Accepted (ignored) findings are not listed.
- `usertwin findings --annotations` prints each finding as a GitHub Actions workflow command (HIGH as `::error`, MEDIUM as `::warning`, LOW as `::notice`) with the element, affected sessions, personas and signals, so a workflow run shows UX problems inline without a report file. Accepted (ignored) findings are not listed. Command characters are escaped; combining it with `--json` is a usage error.
- `usertwin findings --sarif <file>` writes the findings as a SARIF 2.1.0 log for code-scanning dashboards: one rule per friction signal, one result per finding with its severity as the level, the finding id as a stable fingerprint, and the page and element as a logical location (findings are on pages, not source files). Accepted (ignored) findings are not listed.
- `usertwin findings --junit <file>` writes the findings as a JUnit XML report, one test case per finding with its severity, affected sessions, personas, signals and element in the failure text. With `--fail-on` only findings at or above the threshold fail and the rest pass; without it every finding fails. Accepted (ignored) findings are not listed. Markup and characters XML cannot carry are escaped or dropped.
- Accepting known findings: `--ignore <file>` on `usertwin findings` and `usertwin issues` (default: `.usertwinignore` in the working directory when it exists) lists finding ids, one per line with an optional `# reason`. Accepted findings are left out of the findings file, the `--fail-on` gate and filed issues, and are counted in the summary (`ignored`). Ids that match no finding are reported as stale (`unmatchedIgnores`) so the list does not rot. A named file that cannot be read exits 2.
- `usertwin findings --fail-on HIGH|MEDIUM|LOW`: exit 1 when the recorded sessions contain a finding at or above that severity, so one run can gate CI without a baseline file. The findings file is still written; the summary and `--json` output include `failOn` and `exitCode`.
- Signed-in sessions: `--storage-state <file>` on `run`, `compare` and `replay` (and the `storage-state` Action input) starts every session's browser context with the cookies and local storage of a Playwright storage-state file, so flows behind a login can be tested. The file is validated up front (missing, not JSON, wrong shape or empty gives a clear error before any browser starts). It is never copied into recorded sessions; treat it like a password and keep it out of git. Known limit: session storage and tokens held only in memory are not part of a storage state.
- `usertwin compare <urlA> <urlB> --task "<text>"` runs the same personas, runs and tasks against two URLs and prints them side by side: completed sessions, median steps, friction signals, finding counts by severity, the findings only one design has, findings on both whose severity differs, and which design did better (completion rate first, then severity-weighted findings; a tie is reported as a tie). Sessions, `findings.json` and `report.html` of each design are kept under `--out/a` and `--out/b` and the comparison in `--out/compare.json`. Accepts the options of `run` except `--out` defaults to `.usertwin/compare`; `--max-tokens` and `--max-sessions` apply to each design separately; designs run one after the other. Exit code is 0 when every session on both designs completed, 1 otherwise.
- `usertwin run --concurrency <n>` (Action input `concurrency`) runs sessions in parallel, each in its own browser context of one shared browser. Sessions are claimed from the plan in order, `--max-tokens` is enforced across all workers (sessions already running finish), and the summary stays in plan order. Progress lines from concurrent sessions interleave.
- Firefox and WebKit: `--browser chromium|firefox|webkit` on `run` and `replay`, `USERTWIN_BROWSER` and `USERTWIN_BROWSER_PATH` environment variables, and a `browser` Action input. Network-throttled personas use the DevTools protocol on Chromium and a response-delaying request route on the other engines (coarser, same effect on page loads); Firefox has no mobile emulation, so phone personas there get touch and viewport only. Firefox and WebKit are exercised by a dedicated CI job.
- `usertwin issues --repo <owner/name>` files one GitHub issue per finding (severity, affected sessions, evidence steps, persona quotes, axe rules). Findings already filed are recognised by a hidden marker (open or closed) and skipped, `--min-severity` (default MEDIUM) and `--label` filter and tag, `--dry-run` needs no token. The GitHub API cannot upload images, so screenshots appear as images when `--screenshot-base-url` points at where you publish the sessions directory; otherwise each screenshot file is named.
- Multi-task journeys: repeat `--task` (or put one task per line in the Action's `task` input) to run a chain of tasks per persona in the same browser, with cookies, storage and the current page carried over and the model told what it already finished. Each task is its own recorded session carrying a `journey` id, position and length; the chain stops at the first task that is not completed. `run --json` gains `tasks`, `skippedTasks` and a per-session `task` and `journey`. Replaying a later task of a journey is refused with an explanation.
- `usertwin persona new "<description>"` authors a persona with the configured model. The reply is validated (schema, patience and viewport limits, touch/viewport consistency, distinct traits, unique id) and the model is told what was wrong and retried up to three times.
- `usertwin persona check <file>...` validates persona files; `usertwin run --persona-file <file>` runs custom personas, alone or mixed into `--personas`.

## 1.0.0

A ground-up rebuild of the v0.1 JavaScript prototype as a strict TypeScript pnpm monorepo (`core`, `cli`, `viewer`, `action`).

### Added
- Set-of-marks observation and accessibility snapshots; persona device, network-throttle and low-vision rendering.
- Full action space with zod-validated model output (one retry, then a recorded agent error).
- Objective effect detection (DOM mutations, navigation, network, perceptual screenshot hash).
- Friction signals: dead click, rage click, backtrack, loop, scroll thrash, error repeat, dwell, give-up.
- Cross-session findings with element fingerprints, severity scoring, evidence links, persona quotes and axe-core correlation.
- Session trajectories (`.usertwin/sessions/`) and model-free replay by fingerprint (`usertwin replay`).
- `usertwin findings` and `usertwin diff` for regression checks.
- React replay viewer built to one offline HTML file: step timeline, cursor path animation, click heatmap, findings panel, persona comparison.
- `usertwin report`, and `usertwin run` now writes `report.html` next to the sessions.
- GitHub Action: run personas on a preview URL, diff against a baseline, sticky PR comment, optional failure.
- CLI budgets: pre-run token and cost estimate, `--max-tokens`, `--dry-run`, per-session timing, documented exit codes.
- Provider-neutral model access through an OpenAI-compatible endpoint, defaulting to local Ollama.

### Changed
- The ESLint config is TypeScript, so the repository has no JavaScript sources outside build output.

### Known limitations
- Chromium only.
- The opt-in real-model end-to-end suite is not included; default tests use a scripted model and fixture apps.
- Token and cost figures are estimates.
