// Builds the chat messages for one step of the simulated user.
import { ACTION_TYPES } from './actions.js';
import { imagePart } from '@usertwin/core';

export function systemPrompt(persona, task) {
  return [
    `You are role-playing a real person using a website for the first time: ${persona.name}.`,
    persona.description,
    'Traits:',
    ...persona.traits.map((t) => `- ${t}`),
    '',
    `Your goal: ${task}`,
    '',
    'You only know what you can see on screen. Do not use developer knowledge. Think aloud like a real user:',
    'say what you expect, what confuses you, and how sure you are before you act.',
    '',
    'Each turn reply with ONE JSON object and nothing else:',
    '{"thought": "...", "confidence": 0.0-1.0, "action": "<one of ' + ACTION_TYPES.join('|') + '>",',
    ' "element": <id, for click/type>, "text": "<for type>", "direction": "up|down", "reason": "<for give_up/done>"}',
    'Use "done" when the goal is achieved and "give_up" when you would abandon the site.',
  ].join('\n');
}

export function describeElements(elements) {
  if (!elements.length) return '(no interactive elements visible)';
  return elements.map((e) => `[${e.id}] ${e.tag}${e.text ? ` "${e.text}"` : ''}`).join('\n');
}

/** History is a list of event objects from the agent loop; only the last few are replayed. */
export function buildMessages({ persona, task, observation, history, correction }) {
  const recent = history.slice(-6).map((h) => {
    const a = h.action;
    const target = a.element != null ? ` element ${a.element}` : '';
    const outcome = h.error ? `failed: ${h.error}` : h.pageChanged ? 'page changed' : 'nothing visibly changed';
    return `step ${h.step}: you thought "${h.thought}" then did ${a.type}${target} -> ${outcome}`;
  });
  const text = [
    recent.length ? `What you have done so far:\n${recent.join('\n')}\n` : 'This is your first look at the site.\n',
    `Current page: ${observation.title || '(untitled)'} (${observation.url})`,
    'Interactive elements:',
    describeElements(observation.elements),
    correction ? `\nYour last reply was rejected: ${correction}` : '',
  ].join('\n');
  return [
    { role: 'system', content: systemPrompt(persona, task) },
    { role: 'user', content: [{ type: 'text', text }, imagePart(observation.screenshot)] },
  ];
}
