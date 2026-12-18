import { ACTION_TYPES } from '../actions.js';
import { describeMarks, type Observation } from '../browser/observe.js';
import { imagePart, type ChatMessage } from '../llm.js';
import type { Persona } from '../personas.js';
import type { TrajectoryStep } from '../trajectory/schema.js';

/** How many previous steps are replayed to the model. */
export const HISTORY_WINDOW = 6;

/** A task finished earlier in the same journey, and how the persona summed it up. */
export interface EarlierTask {
  task: string;
  summary: string;
}

function journeyLines(earlier: readonly EarlierTask[]): string[] {
  if (earlier.length === 0) return [];
  return [
    '',
    'You are carrying on in the same browser tab, signed in and set up exactly as your earlier tasks left it:',
    ...earlier.map((e, i) => `${String(i + 1)}. ${e.task} - done${e.summary ? `: ${e.summary}` : ''}`),
    'Do not repeat finished tasks; start from the page you are on now.',
  ];
}

export function systemPrompt(persona: Persona, task: string, earlier: readonly EarlierTask[] = []): string {
  const reading =
    persona.readingStyle === 'skims'
      ? 'You skim: you read headings and button text, not paragraphs.'
      : 'You read everything on the page before acting.';
  const literacy = {
    low: 'You take instructions and labels literally and are unsure about technical terms.',
    medium: 'You are comfortable with common web patterns but not with jargon.',
    high: 'You are very comfortable with web conventions.',
  }[persona.techLiteracy];
  return [
    `You are role-playing a real person using a website for the first time: ${persona.name}.`,
    persona.description,
    'Traits:',
    ...persona.traits.map((t) => `- ${t}`),
    reading,
    literacy,
    ...(persona.preferences?.zoom !== undefined && persona.preferences.zoom > 1
      ? [`Your browser is zoomed to ${String(Math.round(persona.preferences.zoom * 100))}%: everything looks larger and the page shows less at a time.`]
      : []),
    ...(persona.preferences?.keyboardOnly === true
      ? ['You do not use a mouse or touch screen: you move through the page with the Tab key and press Enter or Space on the control that has focus, so anything that cannot be reached that way is out of reach for you.']
      : []),
    `You will give up after about ${String(persona.patience)} steps if you are not getting anywhere.`,
    '',
    ...journeyLines(earlier),
    '',
    `Your goal: ${task}`,
    '',
    'You only know what you can see. The screenshot shows numbered boxes on every control you can use; the list gives each number a role and name.',
    'Do not use developer knowledge. Think aloud like a real user: what you expect, what confuses you, how sure you are.',
    '',
    'Reply with ONE JSON object and nothing else. Every action needs "think_aloud". Actions:',
    '{"action":"click","mark":N,"think_aloud":"..."}',
    '{"action":"type","mark":N,"text":"...","think_aloud":"..."}   (end text with a newline to press Enter)',
    '{"action":"select","mark":N,"option":"...","think_aloud":"..."}',
    '{"action":"scroll","direction":"up|down","amount":400,"think_aloud":"..."}',
    '{"action":"back","think_aloud":"..."}   {"action":"wait","think_aloud":"..."}',
    '{"action":"done","summary":"...","think_aloud":"..."}   when the goal is achieved',
    '{"action":"give_up","reason":"...","think_aloud":"..."}   when you would abandon the site',
    `Valid action names: ${ACTION_TYPES.join(', ')}.`,
  ].join('\n');
}

function describeStep(step: TrajectoryStep): string {
  const a = step.action;
  const target = 'mark' in a ? ` [${String(a.mark)}]` : '';
  const result = !step.outcome.ok
    ? `could not be done: ${step.outcome.detail}`
    : step.effect
      ? step.effect.kind === 'none'
        ? 'nothing visibly happened'
        : `effect: ${step.effect.kind}${step.effect.evidence.newMessages.length ? ` (${step.effect.evidence.newMessages.map((m) => JSON.stringify(m)).join(', ')})` : ''}`
      : step.outcome.detail;
  return `step ${String(step.index + 1)}: you thought ${JSON.stringify(a.think_aloud)}, did ${a.action}${target} -> ${result}`;
}

export interface PromptInput {
  persona: Persona;
  task: string;
  observation: Observation;
  history: readonly TrajectoryStep[];
  /** Steps left including this one. */
  stepsLeft: number;
  /** Tasks already finished earlier in the same journey. */
  earlier?: readonly EarlierTask[];
}

/** Build the chat messages for one step: system role, recent history, page text, screenshot. */
export function buildMessages({ persona, task, observation, history, stepsLeft, earlier = [] }: PromptInput): ChatMessage[] {
  const recent = history.slice(-HISTORY_WINDOW).map(describeStep);
  const scroll = observation.scroll;
  const where =
    scroll.maxY > 0 ? `scrolled ${String(Math.round(scroll.y))}px of ${String(Math.round(scroll.maxY))}px` : 'the page does not scroll';
  const text = [
    recent.length ? `What you have done so far:\n${recent.join('\n')}\n` : earlier.length ? 'You have just started this task.\n' : 'This is your first look at the site.\n',
    `Current page: ${observation.title || '(untitled)'} (${observation.url}); ${where}.`,
    observation.offscreen > 0 ? `${String(observation.offscreen)} more controls are off screen.` : '',
    'Controls you can use:',
    observation.marks.length ? describeMarks(observation.marks) : '(none visible)',
    '',
    'Page structure:',
    observation.aria,
    '',
    `You have ${String(stepsLeft)} step${stepsLeft === 1 ? '' : 's'} left.`,
  ]
    .filter((l, i, all) => l !== '' || all[i - 1] !== '')
    .join('\n');
  return [
    { role: 'system', content: systemPrompt(persona, task, earlier) },
    { role: 'user', content: [{ type: 'text', text }, imagePart(observation.screenshot.toString('base64'))] },
  ];
}
