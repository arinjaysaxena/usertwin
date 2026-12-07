# usertwin

> Send a synthetic "confused first-time user" into your web app and get a ranked list of the UX problems it hits.

You give usertwin a URL, a persona and a task ("sign up for a free account"). A vision-capable model drives a real Chromium through Playwright, thinks aloud at every step, and records hesitations, wrong clicks, dead ends and loops. You get a single self-contained HTML report:

- **Replay timeline** with a screenshot and the user's inner monologue for each step
- **Confusion heatmap** over the page, built from where the problems happened
- **Ranked UX problems** (severity x frequency) with the evidence for each

It speaks to any OpenAI-compatible endpoint and defaults to a local Ollama, so nothing leaves your machine unless you point it elsewhere.

## Install

Requires Node 20+ and a Chromium for Playwright.

```sh
git clone https://github.com/arinjaysaxena/usertwin && cd usertwin
corepack enable && pnpm install && pnpm build
pnpm exec playwright install chromium
```

Start a vision-capable local model (default config):

```sh
ollama pull llava
```

## Usage

```sh
node packages/cli/dist/bin.js personas
node packages/cli/dist/bin.js run https://your-app.example \
  --task "sign up and invite a teammate" --personas novice,low-vision --runs 3
```

Options: `--personas` (comma-separated, from `novice`, `skimmer`, `low-vision`, `mobile-impatient`), `--runs` per persona, `--out .usertwin/sessions`, `--max-steps 25`, `--max-sessions 30`, `--model`, `--base-url`, `--headed`, `--json`.

Configuration via environment: `USERTWIN_BASE_URL` (default `http://localhost:11434/v1`), `USERTWIN_MODEL` (default `llava`), `USERTWIN_API_KEY`, `USERTWIN_MAX_STEPS`, `USERTWIN_MAX_SESSIONS`. Set `USERTWIN_CHROMIUM_PATH` to use a system Chromium.

Each session is saved as a trajectory (`.usertwin/sessions/<id>.json` plus one screenshot per step) and the command prints the friction signals found in it: dead clicks, rage clicks, backtracks, loops, scroll thrash, repeated errors, dwell and give-ups.

Exit codes: `0` every session completed the task, `1` at least one did not, `2` usage or runtime error. That makes it usable as a CI gate.

## How it works

1. **Observe.** Interactive elements get numbered boxes drawn on a screenshot, plus an accessibility snapshot. Persona settings change the viewport, network speed and how blurry the screenshot is.
2. **Think.** The model replies with one validated JSON action and a think-aloud string; invalid output is retried once, then the session is recorded as an agent error.
3. **Act.** The action runs as real pointer and keyboard events.
4. **Judge the effect.** DOM mutations, navigation, network activity and a perceptual screenshot hash decide whether the action did anything. This is what makes the signals objective.
5. **Record.** Every step lands in the trajectory file, and the signal detectors run over it.

Tests use fixture apps in `test/apps/` and a scripted model, so they need no network or API key.

## Roadmap

- Multi-task sessions and persona mixes in one report
- Authenticated flows (stored sessions)
- Mobile viewports and touch targets
- Diffing reports between releases
- More personas (screen-reader user, non-native speaker)

## License

MIT
