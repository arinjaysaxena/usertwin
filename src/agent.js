// The simulated-user loop: observe -> ask the model -> execute -> record an event.
import { parseAction } from './actions.js';
import { buildMessages } from './prompt.js';

const MAX_PARSE_RETRIES = 2;

async function decide(llm, args) {
  let correction;
  for (let attempt = 0; ; attempt++) {
    const text = await llm.chat(buildMessages({ ...args, correction }));
    try {
      return parseAction(text);
    } catch (err) {
      if (attempt >= MAX_PARSE_RETRIES) throw err;
      correction = err.message;
    }
  }
}

async function execute(driver, action) {
  switch (action.type) {
    case 'click':
      return driver.click(action.element);
    case 'type':
      return driver.type(action.element, action.text);
    case 'scroll':
      return void (await driver.scroll(action.direction));
    case 'back':
      return void (await driver.back());
    case 'wait':
      return void (await driver.wait(1000));
    default:
      return undefined;
  }
}

/**
 * Run one session. Returns { events, outcome } where outcome is done | gave_up | budget | error.
 * Each event: { step, url, title, screenshot, elements, thought, confidence, action,
 *               target, point, pageChanged, error }.
 */
export async function runAgent({ driver, llm, persona, task, url, maxSteps = 25 }) {
  const events = [];
  await driver.goto(url);
  let outcome = 'budget';
  for (let step = 1; step <= maxSteps; step++) {
    const observation = await driver.observe();
    let decision;
    try {
      decision = await decide(llm, { persona, task, observation, history: events });
    } catch (err) {
      events.push({ step, url: observation.url, title: observation.title, screenshot: observation.screenshot,
        elements: observation.elements, thought: '', confidence: 0, action: { type: 'wait' }, error: err.message });
      outcome = 'error';
      break;
    }
    const { thought, confidence, action } = decision;
    const event = {
      step,
      url: observation.url,
      title: observation.title,
      screenshot: observation.screenshot,
      elements: observation.elements,
      thought,
      confidence,
      action,
      target: action.element != null ? observation.elements[action.element] ?? null : null,
      point: null,
      pageChanged: false,
      error: null,
    };
    events.push(event);
    if (action.type === 'done' || action.type === 'give_up') {
      outcome = action.type === 'done' ? 'done' : 'gave_up';
      break;
    }
    try {
      event.point = (await execute(driver, action)) ?? null;
      const after = await driver.observe();
      event.pageChanged = after.url !== observation.url || after.title !== observation.title ||
        after.elements.length !== observation.elements.length || after.screenshot !== observation.screenshot;
    } catch (err) {
      event.error = err.message;
    }
  }
  return { events, outcome };
}
