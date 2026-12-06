# usertwin

> Send a synthetic "confused first-time user" into your web app and get a ranked list of the UX problems it hits.

You give usertwin a URL, a persona and a task ("sign up for a free account"). A vision-capable model drives a real Chromium through Playwright, thinks aloud at every step, and records hesitations, wrong clicks, dead ends and loops. You get a single self-contained HTML report:

- **Replay timeline** with a screenshot and the user's inner monologue for each step
- **Confusion heatmap** over the page, built from where the problems happened
- **Ranked UX problems** (severity x frequency) with the evidence for each

It speaks to any OpenAI-compatible endpoint and defaults to a local Ollama, so nothing leaves your machine unless you point it elsewhere.

![demo](docs/demo.gif)
<!-- GIF placeholder. To record it:
  1. npm install && npx playwright install chromium
  2. In terminal A: node examples/sample-app/server.js
  3. In terminal B (screen recorder running): npx usertwin run http://localhost:4173 --persona novice --task "create an account" --headed
  4. When it finishes, open usertwin-report/report.html and scroll the timeline and heatmap.
  5. Trim to ~20 seconds, export as docs/demo.gif (under 5 MB). -->

## Install

Requires Node 20+.

```sh
git clone https://github.com/arinjaysaxena/usertwin && cd usertwin
npm install
npm install playwright && npx playwright install chromium
```

Start a vision-capable local model (default config):

```sh
ollama pull llava
```

## Usage

```sh
usertwin personas
usertwin run https://your-app.example --task "sign up and invite a teammate" --persona novice
```

Options: `--persona novice|skimmer|low-vision|mobile-impatient`, `--out usertwin-report`, `--max-steps 25`, `--model`, `--base-url`, `--headed`, `--json`.

Configuration via environment: `USERTWIN_BASE_URL` (default `http://localhost:11434/v1`), `USERTWIN_MODEL` (default `llava`), `USERTWIN_API_KEY`, `USERTWIN_MAX_STEPS`.

Exit codes: `0` task completed, `1` task not completed (problems found), `2` usage or runtime error. That makes it usable as a CI gate.

### Try it on the bundled sample app

`examples/sample-app` is a small signup flow with deliberate flaws: a low-contrast "Proceed" link as the main call to action, a sign-in page that never says how to register, unlabeled form fields, and an error page that does not say what went wrong.

```sh
node examples/sample-app/server.js &
usertwin run http://localhost:4173 --task "create an account" --persona novice
open usertwin-report/report.html
```

## How it works

1. **Observe.** The driver takes a screenshot and lists numbered interactive elements with bounding boxes.
2. **Think.** The prompt builder combines the persona, task, history and elements; the model replies with its thoughts and one action (`click`, `type`, `scroll`, `wait`, `back`, `give_up`, `done`).
3. **Act.** The action runs in the browser; click coordinates and whether the page changed are recorded.
4. **Analyze.** A detector flags hesitation, wrong clicks (no page change), dead ends, loops and give-ups, then ranks and deduplicates them by element and page.
5. **Report.** Everything is rendered to one HTML file, plus `summary.json`.

Tests use a mock LLM and a mock driver, so they need no network, browser or API key.

## Roadmap

- Multi-task sessions and persona mixes in one report
- Authenticated flows (stored sessions)
- Mobile viewports and touch targets
- Diffing reports between releases
- More personas (screen-reader user, non-native speaker)

## License

MIT
