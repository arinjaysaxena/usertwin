// The action vocabulary the simulated user may emit, and a tolerant parser for model output.
export const ACTION_TYPES = ['click', 'type', 'scroll', 'wait', 'back', 'give_up', 'done'];

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  if (start === -1) return null;
  // Scan for the matching closing brace, respecting strings.
  let depth = 0;
  let inStr = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return candidate.slice(start, i + 1);
  }
  return null;
}

/**
 * Parse model output into { thought, confidence, action }.
 * Throws with a message suitable for feeding back to the model as a correction.
 */
export function parseAction(text) {
  const raw = extractJson(String(text ?? ''));
  if (!raw) throw new Error('No JSON object found. Reply with a single JSON object.');
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON. Reply with a single valid JSON object.');
  }
  const type = obj.action;
  if (!ACTION_TYPES.includes(type)) {
    throw new Error(`Unknown action "${type}". Use one of: ${ACTION_TYPES.join(', ')}.`);
  }
  const action = { type };
  if (type === 'click' || type === 'type') {
    if (!Number.isInteger(obj.element) || obj.element < 0) {
      throw new Error(`"${type}" needs an integer "element" id from the element list.`);
    }
    action.element = obj.element;
  }
  if (type === 'type') {
    if (typeof obj.text !== 'string') throw new Error('"type" needs a string "text".');
    action.text = obj.text;
  }
  if (type === 'scroll') action.direction = obj.direction === 'up' ? 'up' : 'down';
  if (type === 'give_up' || type === 'done') action.reason = String(obj.reason ?? '');
  let confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.5;
  return {
    thought: String(obj.thought ?? ''),
    confidence: Math.min(1, Math.max(0, confidence)),
    action,
  };
}
