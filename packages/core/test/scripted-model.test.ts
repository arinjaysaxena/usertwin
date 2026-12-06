import { describe, expect, it } from 'vitest';
import { askForAction, ScriptedModel, ScriptExhaustedError, type Action } from '../src/index.js';

const click: Action = { action: 'click', mark: 2, think_aloud: 'the big button' };

describe('ScriptedModel', () => {
  it('replies with each step in order and records every request', async () => {
    const model = new ScriptedModel([click, { action: 'done', summary: 'ok', think_aloud: 'finished' }]);
    const first = await askForAction(model, [{ role: 'user', content: 'step 1' }]);
    const second = await askForAction(model, [{ role: 'user', content: 'step 2' }]);
    expect(first.action).toEqual(click);
    expect(second.action.action).toBe('done');
    expect(model.requests).toHaveLength(2);
    expect(model.remaining).toBe(0);
  });

  it('exercises the retry path with raw invalid text', async () => {
    const model = new ScriptedModel([{ raw: 'I would click the button' }, click]);
    const result = await askForAction(model, [{ role: 'user', content: 'go' }]);
    expect(result.retried).toBe(true);
    expect(result.action).toEqual(click);
  });

  it('fails loudly when the script runs out', async () => {
    const model = new ScriptedModel([]);
    await expect(model.chat([])).rejects.toBeInstanceOf(ScriptExhaustedError);
  });
});
