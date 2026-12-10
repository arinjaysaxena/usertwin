# Changelog

## Unreleased

### Added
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
