# usertwin plan

Status: v1.0.0 released; working on roadmap. Spec: [docs/DESIGN.md](docs/DESIGN.md).

v0.1 was a JavaScript prototype. v1 is a pnpm-workspace TypeScript monorepo with set-of-marks observation, objective friction signals, cross-session findings, recorded replay for UX regression tests, a React replay viewer and a GitHub Action.

Rules for v1:
- Work through the milestones in order; one or two tasks per working session, each a complete, tested change.
- v1 ships only when **every acceptance criterion** below passes and not before **2026-12-10**.
- After v1 ships, keep going down the Roadmap section. There is always a next task.

## Milestone 1: monorepo foundation (2026-12-06)
- [x] pnpm workspace with `packages/core`, `packages/cli`, `packages/viewer`, `packages/action`; strict tsconfig base, tsup, vitest, typescript-eslint; CI with Playwright Chromium
- [x] Port config, personas and the LLM client to `packages/core` in TypeScript with zod-validated model output
- [x] Fixture apps in `test/apps/` with deliberate UX flaws, plus a local static server for tests

## Milestone 2: observation + actions (2026-12-07)
- [x] Set-of-marks overlay injection and aria snapshot extraction
- [x] Persona device, network-throttle and low-vision rendering
- [x] Action executor for the full action space, with a scripted fake model for tests

## Milestone 3: effect detection (2026-12-08)
- [x] MutationObserver, navigation and network monitors plus a perceptual screenshot hash; classify each action's effect
- [x] Session trajectory recording (`.usertwin/sessions/`) with screenshots

## Milestone 4: friction signals (2026-12-09)
- [x] Detectors: dead click, rage click, backtrack, loop, scroll thrash, error repeat, dwell, give-up; unit tests for each
- [x] Port the agent loop to the new modules and delete `src/` JavaScript (repo TypeScript only)

## Milestone 5: findings (2026-12-10)
- [x] Element fingerprinting and cross-session grouping
- [x] Severity scoring, evidence linking and persona quotes
- [x] axe-core correlation
- [x] Golden findings JSON for each fixture app

## Milestone 6: viewer (2026-12-11)
- [x] React viewer: session list, step timeline, set-of-marks screenshots, think-aloud
- [x] Cursor path animation, click heatmap, findings panel, persona comparison
- [x] Single-file HTML build and a Playwright smoke test

## Milestone 7: replay + regression (2026-12-12)
- [x] `usertwin replay` (model-free, by fingerprint)
- [x] `usertwin findings` export and `usertwin diff` of two findings files
- [x] GitHub Action: run personas on a preview URL, diff against the baseline, post a sticky comment, optionally fail

## Milestone 8: v1 release (2026-12-14)
- [x] CLI polish: budgets, cost estimate, progress output, exit codes
- [x] README rewrite with a real report screenshot, quick start, persona reference, Action usage, how it works
- [x] CHANGELOG, version 1.0.0, release notes

### v1 acceptance criteria
- [x] No JavaScript sources outside build output; `tsc -b` clean in strict mode
- [x] Every fixture-app flaw is detected as a finding by the scripted model run
- [x] Replay of a recorded session reproduces the same states without a model
- [x] Diff correctly reports a new HIGH finding when a fixture flaw is introduced
- [x] Viewer builds to one HTML file that opens offline
- [x] CI green with Playwright Chromium

## Roadmap (after v1, keep working down this list)
- [x] Persona authoring from a short description, with validation
- [x] Multi-task journeys (task chains with state carried across)
- [x] Firefox and WebKit support (implemented: `--browser`, `USERTWIN_BROWSER`, action `browser` input, request-routing network throttle; Firefox/WebKit are verified only by the CI `engines` job, so tick this once that job is green)
- [x] Compare two URLs side by side (`usertwin compare <urlA> <urlB>`: same personas and tasks on both designs, completion, steps, friction signals and findings side by side)
- [x] Export findings as GitHub issues with screenshots (screenshots embed via `--screenshot-base-url`; the GitHub API has no image upload)
- [x] Performance: parallel sessions with browser contexts (`--concurrency`, action input `concurrency`)
- [x] Signed-in sessions: `--storage-state` (cookies and local storage) on run, compare, replay and the Action
- [x] Gate a single run in CI without a baseline: `usertwin findings --fail-on <severity>`
- [x] Accept known findings: `--ignore` / `.usertwinignore` for `findings` and `issues`, with stale-entry warnings
- [x] Show findings in CI test-result views: `usertwin findings --junit <file>` writes a JUnit XML report
- [x] Show findings as GitHub Actions annotations: `usertwin findings --annotations`
- [x] Show findings on the GitHub job summary page: `usertwin findings --summary <file>` appends a Markdown table
- [x] Show the regression diff on the GitHub job summary page: `usertwin diff --summary <file>` appends a Markdown table
- [x] Show regressions as GitHub Actions annotations: `usertwin diff --annotations`
- [x] Show findings in code scanning: `usertwin findings --sarif <file>` writes a SARIF 2.1.0 log
- [x] Show the regression diff in CI test views and code scanning: `usertwin diff --junit <file>` and `--sarif <file>`
- [x] Show the replay result in CI test views and job summaries: `usertwin replay --junit <file>` and `--summary <file>`
- [x] Accept known findings in the regression diff: `usertwin diff --ignore`
- [x] Survive flaky model endpoints: per-request timeout and retries with backoff for network errors, 408/425/429 and 5xx (`USERTWIN_LLM_RETRIES`, `USERTWIN_LLM_TIMEOUT_MS`)
- [x] Show a run in CI test views and job summaries: `usertwin run --junit <file>` and `--summary <file>`
- [x] Show an A/B comparison on the job summary page and gate on a worse candidate: `usertwin compare --summary <file>` and `--fail-if-worse`
- [x] Show an A/B comparison in CI test views: `usertwin compare --junit <file>`
- [x] Personas with system preferences: `preferences` (`colorScheme`, `reducedMotion`, `highContrast`) emulated as media features
- [x] Personas that zoom in: `preferences.zoom` (1 to 5) emulates browser zoom by reflowing the page in a smaller CSS viewport, so content that does not reflow shows up in sessions
- [x] Personas that use only the keyboard: `preferences.keyboardOnly` reaches controls with Tab and activates them with Enter or Space, so controls the keyboard cannot reach show up as out of reach
- [x] Flag tap targets too small for touch: a `small_target` friction signal for touch personas (WCAG 2.5.8, 24 by 24 CSS pixels)
- [x] Flag fields that are typed into again and again: a `retype` friction signal
- [x] Flag controls with no accessible name: an `unlabeled` friction signal for a control that is clicked, typed into or selected without a label, text, alt text or title (WCAG 4.1.2, 2.5.3)
- [x] Flag controls that show no focus indicator: a `no_focus_indicator` friction signal for keyboard-only personas (WCAG 2.4.7)
- [x] Flag text too faint to read: a `low_contrast` friction signal for a control that is used although its text is under 4.5:1 (3:1 for large text) against its background (WCAG 1.4.3)
- [x] Flag links that do not say where they lead: a `vague_link` friction signal for a followed link whose text is a stock phrase such as "click here" (WCAG 2.4.4)
- [x] Flag links that share their text with links that go elsewhere: an `ambiguous_link` friction signal for a followed link whose text another link on the page shares (WCAG 2.4.4)
- [x] Name clicks on disabled controls: a `disabled_click` friction signal that replaces `dead_click` for a control that was `disabled` or `aria-disabled`
- [x] Show a diverged replay as a GitHub Actions annotation: `usertwin replay --annotations`
- [x] Flag clickable elements with no role: a `no_role` friction signal for a click on a `div` or `span` made clickable (WCAG 4.1.2, 2.1.1)
- [x] Flag links that go nowhere: an `empty_link` friction signal for a click on a link whose `href` is empty, `#` or a `javascript:` URL (WCAG 4.1.2, 2.4.4)
- [x] Flag buttons that share their name: an `ambiguous_button` friction signal for a clicked button whose name another button on the page shares (WCAG 2.4.6, 4.1.2)
- [x] Flag buttons that do not say what they do: a `vague_button` friction signal for a clicked button whose name is a stock phrase such as "Click here" (WCAG 2.4.6)
- [x] Flag fields that share their name: an `ambiguous_field` friction signal for a typed-into or chosen field whose name another field on the page shares (WCAG 2.4.6, 3.3.2)
- [x] Flag locked fields that are edited anyway: a `locked_field` friction signal for typing into or choosing from a `disabled`, `aria-disabled` or `readonly` field
- [x] Flag toggles that are flipped again and again: a `toggle_flip` friction signal for a checkbox or switch clicked three or more times on one page
- [x] Flag toggles that do not toggle: a `stuck_toggle` friction signal for a click on a checkbox, switch or disclosure that looks the same on the next step of the page (WCAG 4.1.2, 3.2.2)
- [x] Flag links that open a file without saying so: an `unannounced_file` friction signal for a click on a link to a PDF, Office, CSV or ZIP file whose text does not name the type (WCAG 2.4.4)
- [x] Flag links that open a new window without saying so: a `new_window` friction signal for a click on a `target="_blank"` link whose text does not announce it (WCAG 3.2.5)
- [x] Flag forms that refuse silently: a `silent_validation` friction signal for a button click that does nothing while required fields are empty, in place of the dead click (WCAG 3.3.1)
- [x] Flag fields that stay invalid without saying why: an `unexplained_invalid` signal for repeated entries into a field the page keeps marked invalid with no validation message
- [x] Flag required fields that are not marked as required: an `unmarked_required` friction signal for a field that only turns invalid after a click, with nothing saying it was required (WCAG 3.3.2)
- [x] Flag typed text that vanishes: a `lost_input` friction signal for a field that is empty again after the person typed into it
- [x] Flag fields that rewrite what people type: an `altered_input` friction signal for a field that keeps different letters and digits than were entered, such as a length limit that cuts the entry off
- [x] Flag dropdown choices that do not stick: a `reverted_choice` friction signal for a dropdown that shows its old value on the step after an option was chosen
- [x] Flag fields that do not say what to enter: a `vague_field` friction signal for typing into or choosing from a field whose name is a stock phrase such as "Input" or "Type here" (WCAG 2.4.6, 3.3.2)
- [x] Flag pages whose title says nothing: a `vague_title` friction signal for a page the person acted on whose title is empty, a stock phrase such as "Untitled" or just its address (WCAG 2.4.2)
- [x] Flag pages that share a title: a `shared_title` friction signal for two pages the person acted on whose titles are the same, so tabs and history cannot tell them apart (WCAG 2.4.2)
- [x] Flag choices that share their name: an `ambiguous_choice` friction signal for a clicked checkbox, radio button or switch whose name another such control on the page shares (WCAG 2.4.6, 3.3.2)
- [x] Flag choices that do not say what they select: a `vague_choice` friction signal for a clicked checkbox, radio button or switch whose name is a stock phrase such as "Checkbox" or "Option 2" (WCAG 2.4.6, 3.3.2)
- [x] Flag links and buttons named after an image file: a `filename_name` friction signal for a click on a control whose name is a file name such as "icon-arrow.svg" (WCAG 1.1.1, 2.4.4, 4.1.2)
- [x] Flag links named with a web address: a `url_name` friction signal for a followed link whose text is a bare URL such as "https://example.com/pricing" (WCAG 2.4.4)
- [x] Flag controls named with symbols only: a `symbol_name` friction signal for a click on a link or button whose name has no letter or digit, such as "×" or ">>" (WCAG 2.4.4, 4.1.2)
- [x] Flag controls whose name is a whole paragraph: a `long_name` friction signal for a click on a link or button whose name is over 120 characters (WCAG 2.4.4, 2.4.6)
- [x] Flag links whose name is cut off: a `truncated_name` friction signal for a followed link whose name ends in an ellipsis after at least three words (WCAG 2.4.4)
- [x] Flag names spelled out letter by letter: a `spelled_name` friction signal for a click on a link or button whose name is single letters set apart by spaces, such as "S H O P  N O W" (WCAG 1.3.2, 2.4.6)
- [x] Flag names that repeat themselves: a `repeated_name` friction signal for a click on a link or button whose name says the same words twice or more, such as "Shop Shop" (WCAG 2.4.6, 2.5.3)
- [x] Flag names written in capitals: a `shouting_name` friction signal for a click on a link or button whose name is a whole sentence with no lowercase letter (WCAG 3.1.5 advisory, 2.4.6)
