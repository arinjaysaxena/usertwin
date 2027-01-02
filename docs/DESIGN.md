# usertwin v1 design

> Usability testing with synthetic users: personas with real goals drive a real browser, and usertwin measures exactly where they struggle.

## The problem

Real usability studies are slow and expensive, so most teams skip them. Analytics show *that* users drop off, not *why*. usertwin runs a panel of synthetic users (personas with different skills, patience, devices and accessibility needs) through a task in a real browser. It turns their struggles into **objective friction signals** and ranked, evidence-backed UX findings. It can also run in CI to catch UX regressions on every preview deployment.

## What v1 does

```
$ usertwin run https://staging.example.com \
    --task "Sign up and invite a teammate" \
    --personas novice,low-vision,mobile-impatient --runs 3

9 sessions · 6 completed · 3 gave up · median 14 steps
Top findings
  1. HIGH  "Invite" button is below the fold on mobile; 3/3 mobile sessions scrolled past it and gave up
           evidence: dead scroll ×7, rage clicks on disabled "Continue" ×4 · sessions m1 m2 m3
  2. HIGH  Password rules shown only after a failed submit; 5/9 sessions hit the same error twice
  3. MED   Low-contrast helper text (axe: color-contrast) read wrongly by low-vision persona in 2/3 sessions
Report: usertwin-report/index.html
```

## Language and tooling

- **TypeScript** throughout, as a **pnpm workspace monorepo**:
  - `packages/core`: agent loop, browser driver, signals, findings
  - `packages/cli`: the `usertwin` command
  - `packages/viewer`: React + Vite replay viewer, built to a single self-contained HTML file
  - `packages/action`: GitHub Action for UX regression checks
- Playwright (Chromium) for the browser, `axe-core` for accessibility checks, `zod` for validating model output, `vitest` for tests, `typescript-eslint`, and `tsup` builds for the Node packages.
- **Migration:** the JavaScript prototype in `src/` is ported into `packages/core` and `packages/cli`, then deleted. The repo must end up TypeScript only.

## Architecture

### Observation

On each step the agent receives:
- a screenshot with **set-of-marks** overlays (numbered boxes on every interactive element, drawn by an injected script);
- a compact accessibility snapshot (role, name, state for each marked element) from Playwright's aria snapshot;
- the URL, the page title, and the last few actions with their observed effects.

Persona settings change what the agent sees and how it is constrained:
- **Device:** viewport and touch emulation for mobile personas.
- **Network:** throttling through CDP for "slow 3G" personas on Chromium; on Firefox and WebKit a request-routing fallback delays each response by latency plus transfer time.
- **Vision:** low-vision personas get a blurred, lower-contrast screenshot through CSS filters.
- **Preferences:** optional system settings (dark mode, reduced motion, high contrast) emulated as media features, and a browser zoom (1-5x) emulated by laying the page out in a viewport divided by the zoom at a proportionally higher device scale factor, and keyboard-only use (focus moves with Tab from the top of the page and Enter or Space activates, so controls the keyboard cannot reach are out of reach for that persona).
- **Behaviour:** patience (a step and time budget before giving up), tech literacy (how literally instructions are read), reading style (skims or reads everything) and language.

### Action space

`click(mark)`, `type(mark, text)`, `select(mark, option)`, `scroll(direction, amount)`, `back()`, `wait()`, `done(summary)` and `give_up(reason)`. Every action also requires a `think_aloud` string. The model output is validated with zod. Invalid output is retried once, then the session is recorded as an agent error, never silently skipped.

### Effect detection

After each action, an injected MutationObserver, URL and navigation events, network activity and a screenshot perceptual hash decide what the action actually did: navigation, DOM change, form validation shown, or **no effect**. This is what makes the friction signals objective rather than model opinion.

### Friction signals (computed, not asked)

| Signal | Definition |
|---|---|
| Dead click | a click with no observable effect |
| Disabled click | a click lands on a control that is disabled (`disabled` or `aria-disabled`); reported instead of a dead click |
| Rage click | 3+ clicks on the same element within a few seconds |
| Backtrack | `back()`, or returning to a previously visited URL state |
| Loop | the same (URL, DOM-hash) state visited 3+ times |
| Scroll thrash | alternating scroll directions with no other action between |
| Error repeat | the same validation message seen twice |
| Dwell | think-aloud mentions confusion plus an above-median step time |
| Retype | the same field is typed into 3 or more times on one page |
| Unlabeled | a control is clicked, typed into or selected although it has no accessible name (WCAG 4.1.2, 2.5.3) |
| No focus indicator | a keyboard-only persona tabs to a control and nothing about it looks different once it has focus (WCAG 2.4.7) |
| Low contrast | a control is clicked, typed into or selected although its text has less than 4.5:1 contrast (3:1 for large text) against its background (WCAG 1.4.3) |
| Vague link | a link whose text is a stock phrase ("click here", "read more") is followed (WCAG 2.4.4) |
| Ambiguous link | a link is followed although another link on the page has the same text and goes elsewhere (WCAG 2.4.4) |
| No role | a click lands on a clickable element that has no role (a `div` or `span` with a handler or tabindex), so assistive technology does not announce it as a control (WCAG 4.1.2, 2.1.1) |
| Ambiguous button | a button is clicked although other buttons on the page have the same name, so the name does not say which item it acts on (WCAG 2.4.6, 4.1.2) |
| Vague button | a button is clicked although its name is a stock phrase ("Click here", "Button") that says nothing about what it does (WCAG 2.4.6) |
| Vague field | a person types into or chooses from a field whose name is a stock phrase ("Input", "Type here") that does not say what belongs in it (WCAG 2.4.6, 3.3.2); unnamed fields are Unlabeled; one signal per field and page |
| Vague title | the person acted on a page whose title is empty, a stock phrase ("Untitled", "React App") or just its address, so tabs, history and the screen-reader announcement on load do not say where they are (WCAG 2.4.2); judged by the first title seen on the page; one signal per page path |
| Shared title | two pages the person acted on carry the same title, so tabs, history and the announcement on load cannot tell them apart (WCAG 2.4.2); judged by the first title seen on each page, case and spacing ignored; blank and stock titles stay Vague title; one signal per page path, naming the other pages |
| Ambiguous choice | a checkbox, radio button or switch was clicked although other such controls on the page carry exactly the same name (WCAG 2.4.6, 3.3.2); unnamed controls stay Unlabeled; one signal per element and page |
| Vague choice | a checkbox, radio button or switch was clicked although its name is a stock phrase ("Checkbox", "Toggle", "Option 2") that says nothing about what it selects (WCAG 2.4.6, 3.3.2); unnamed controls stay Unlabeled and shared names stay Ambiguous choice; one signal per element and page |
| URL name | a link was followed although its text is a bare web address ("https://example.com/pricing"), read out character by character and silent about the destination (WCAG 2.4.4); unnamed links stay Unlabeled; one signal per element and page |
| Symbol name | a link or button was clicked although its name is only symbols or punctuation ("×", ">>", "☰"), which screen readers skip or read inconsistently, so the name does not say what it does (WCAG 2.4.4, 4.1.2); unnamed controls stay Unlabeled; one signal per element and page |
| Long name | a link or button was clicked although its name is longer than 120 characters (whitespace collapsed), usually a whole card wrapped in one link, read out in full each time and impossible to say by voice (WCAG 2.4.4, 2.4.6); unnamed controls stay Unlabeled; one signal per element and page |
| Truncated name | a link was followed although its name ends in an ellipsis after at least three words ("Our new pricing plans for small te…"), a headline cut to a length limit so the name read out is incomplete (WCAG 2.4.4); buttons are left alone because "Save as…" conventionally opens a dialog, and "Read more…" stays a vague link; one signal per element and page |
| Repeated name | a link or button was clicked although its name says the same words twice or more ("Shop Shop"), usually visible and hidden text both left in the name, so a screen reader reads it out again and again and a voice command has to repeat it (WCAG 2.4.6, 2.5.3); one signal per element and page |
| Shouting name | a link or button was clicked although its name is at least three words and twelve letters with no lowercase letter ("SUBSCRIBE TO OUR NEWSLETTER TODAY"), hard to read and often spelled out by screen readers (WCAG 3.1.5 advisory, 2.4.6); short labels such as "SIGN IN" and capitals applied in CSS are not flagged; one signal per element and page |
| Spelled-out name | a link or button was clicked although its name is single letters set apart by spaces ("S H O P  N O W", at least four), a letter-spacing effect made with real spaces, so a screen reader announces each letter on its own and the name cannot be found by text or said by voice (WCAG 1.3.2, 2.4.6); letter-spacing in CSS is not flagged; one signal per element and page |
| File-name name | a link or button was clicked although its name is an image file name ("icon-arrow.svg"), the fallback for an image with no alt text (WCAG 1.1.1, 2.4.4, 4.1.2); unnamed controls stay Unlabeled; one signal per element and page |
| Ambiguous field | a field is typed into or chosen from although other fields on the page have the same name, so the name does not say which is which (WCAG 2.4.6, 3.3.2) |
| Locked field | a field that is `disabled`, `aria-disabled` or `readonly` is typed into or chosen from, a value that looks editable but is not (counts attempts that failed to run too) |
| Toggle flip | a checkbox or switch is clicked three or more times on one page, so the person cannot tell its state or what it does (failed clicks are not counted) |
| Stuck toggle | a checkbox, switch or disclosure that reports a state (`checked`, `expanded`) looks the same on the next step of the page after a click, so the person cannot tell whether the click registered (WCAG 4.1.2, 3.2.2; radios and clicks that cannot be followed up are skipped) |
| Empty link | a click lands on a link whose `href` is empty, `#` or a `javascript:` URL, a button in disguise (WCAG 4.1.2, 2.4.4) |
| New window | a click lands on a link with `target="_blank"` whose text does not say it opens a new window or tab ("window", "tab", "external", "opens in a new ..."), so the person loses the back button without warning (WCAG 3.2.5) |
| Unannounced file | a click lands on a link to a document or archive (`pdf`, `doc(x)`, `xls(x)`, `ppt(x)`, `csv`, `zip`) whose text neither names the type nor says "download", so the person cannot choose to skip a large file or know which program opens it (WCAG 2.4.4) |
| Silent validation | a button is clicked while required fields (empty, enabled text fields or unchecked checkboxes) are on the page and nothing visible happens, so the form refuses without saying what is missing (WCAG 3.3.1); reported instead of the dead click it explains, and a click that shows a validation message is not flagged |
| Unexplained invalid field | a field is entered at least twice on one page and the next step still shows it marked invalid (`aria-invalid`) while the entry produced no validation message, so the person has to guess the expected format (WCAG 3.3.1, 3.3.3); one signal per field and page |
| Unmarked required field | a click is followed, on the same page, by a field marked invalid that carried neither `required` / `aria-required` nor a name saying so ("required", "mandatory", an asterisk), so the person learns the rule by failing it (WCAG 3.3.2); one signal per field and page |
| Lost input | text typed into a field is gone: a later step on the same page shows the field empty although the person never cleared it (an entry of empty text) or typed into it again, so they have to enter it again; fields whose value is not recorded (passwords), locked fields and failed entries are not judged; one signal per field and page |
| Altered input | the step after a successful entry shows the field with different letters and digits than were typed (a length limit that cuts the text off, a field that filters or rewrites it); reformatting that keeps every letter and digit (masks, capitals), emptied fields (see lost input), unrecorded values and locked fields are not judged; one signal per field and page |
| Reverted choice | the step after a successful dropdown choice shows the dropdown with the value it had before, and the option chosen differs (by letters and digits) from that value; failed choices, locked dropdowns, unrecorded values and a change of page are not judged; one signal per dropdown and page |
| Small target | a touch persona taps a control smaller than 24 by 24 CSS pixels (WCAG 2.5.8; links in text are exempt) |
| Give-up | the session ends via `give_up` or by exhausting its budget |

### Findings

- An element fingerprint (role, accessible name, a stable selector built from a CSS path with ids and data-attributes, and the URL pattern) lets the same problem be grouped **across sessions and personas**.
- Severity = frequency across sessions × signal weight × task impact (did the session fail?).
- Each finding links to the sessions and steps that evidence it, with persona quotes from the think-aloud.
- The axe-core results for each visited page are correlated with findings, for example a contrast violation on an element the low-vision persona misread.

### Recording, replay and regression

- Every session is saved as a **trajectory** (`.usertwin/sessions/<id>.json` plus screenshots): observations, actions and effects.
- `usertwin replay <session>` re-executes the recorded actions **without a model**, by fingerprint, so a UX flow becomes a deterministic regression test.
- `usertwin diff baseline.json current.json` compares two runs' findings: new findings, resolved findings, and worse completion rates.
- `usertwin compare <urlA> <urlB> --task "..."` runs the same personas and tasks on two designs (A, then B) and compares them: completion rate, median steps, friction signals and findings paired by element fingerprint (which ignores the host), with a leader chosen by completion rate first and severity-weighted findings second. Each design keeps its own sessions, findings file and report under the output directory.
- The **GitHub Action** runs the configured personas against a preview URL, diffs the results against the baseline stored in the repo, and posts a sticky PR comment. It can fail the check when a new HIGH finding appears.

### Model access

OpenAI-compatible chat completions with image input (`USERTWIN_BASE_URL`, `USERTWIN_MODEL`, `USERTWIN_API_KEY`), defaulting to a local Ollama vision model. Budget controls: `--max-steps` and `--max-sessions`, plus a token and cost estimate printed before the run.

### Viewer

A React app built to a single HTML file:
- session list with completion and signal counts;
- a step timeline with the screenshot, set-of-marks, the action taken, the think-aloud text and the detected effect;
- an animated cursor path;
- a **click heatmap** over each page (dead clicks in red);
- a findings panel that links to steps;
- a persona comparison table.

## Quality bar

- **Fixture web apps** live in `test/apps/` (small static sites with deliberate flaws: below-the-fold CTA, late password rules, disabled button without explanation, low contrast) and are served locally during tests.
- A **scripted fake model** (deterministic policy) drives the agent in tests, so the default CI needs no model or network. Playwright Chromium runs in CI.
- Unit tests for every signal detector, the fingerprinting and the severity scoring, plus golden tests for findings JSON.
- Viewer component tests (vitest + Testing Library) and one Playwright smoke test of the built report.
- Opt-in `pnpm e2e:model` for a real model run against the fixture apps.

## Out of scope for v1

Hosted dashboards, native mobile apps, and sessions that require real login credentials (personas use test accounts from config only).
