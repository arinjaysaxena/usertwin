# usertwin plan

**Pitch.** usertwin sends an AI "confused first-time user" into your web app. You give it a URL, a persona and a task ("sign up and invite a teammate"). A vision-capable model drives a real Chromium (Playwright), thinks aloud at every step, and records hesitations, wrong clicks, dead ends and loops. You get a self-contained HTML report: a replay timeline with screenshots, a confusion heatmap over the page, and a ranked list of UX problems with evidence. It talks to any OpenAI-compatible endpoint and defaults to local Ollama, so nothing leaves your machine unless you point it elsewhere.

## v0.1 scope
- CLI: `usertwin run <url> --persona <id> --task "<text>"`, `usertwin personas`
- 3 built-in personas: novice, skimmer, low-vision
- Playwright driver with numbered-element observations + screenshots
- Agent loop with thinking-aloud, step budget, loop/dead-end detection
- Findings detector + ranking (severity x frequency)
- Single-file HTML report: timeline, heatmap, ranked problems
- Tests never touch the network or a real browser (mock LLM and driver)

## Day 1 (2026-11-20) - foundations
- [x] Project skeleton: ESM, node:test, eslint, CI workflow
- [x] Persona definitions + `usertwin personas`
- [x] Provider-neutral config (OpenAI-compatible URL/model/key, Ollama default)
- [x] LLM client (chat completions with image input) with injectable fetch + tests
- [x] Action schema: parse/validate model output (click, type, scroll, wait, back, give_up, done)

## Day 2 (2026-11-21) - agent + browser
- [x] Browser driver interface + Playwright implementation (observe: screenshot, numbered interactive elements with bounding boxes)
- [x] Prompt builder (persona, task, history, element list)
- [x] Agent loop with step budget, producing an event log; tested with mock driver/LLM
- [x] Executing actions against the driver, recording click coordinates and outcomes

## Day 3 (2026-11-22) - analysis + report
- [x] Findings detector: hesitation, wrong click (no page change), dead end, loops, give-up
- [x] Ranking: severity x frequency, deduplicated by element/page
- [x] Heatmap aggregation of problem coordinates
- [x] Self-contained HTML report (timeline with screenshots, heatmap overlay, ranked list)

## Day 4 (2026-11-23) - ship
- [x] Wire CLI `run` end to end, output dir, exit codes, `--json`
- [x] Demo instructions against a bundled sample app with deliberate UX flaws
- [x] README (pitch, GIF recording steps, install, usage, how it works, roadmap)
- [x] LICENSE (MIT), polish, CI green

Status: v0.1 shipped
