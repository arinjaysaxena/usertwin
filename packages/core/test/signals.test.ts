import { describe, expect, it } from 'vitest';
import {
  countSignals,
  DEFAULT_DETECTOR_OPTIONS as DEFAULTS,
  detectBacktracks,
  detectDeadClicks,
  detectDwell,
  detectErrorRepeats,
  detectGiveUp,
  detectLoops,
  detectRageClicks,
  detectRetypes,
  detectToggleFlips,
  detectStuckToggles,
  detectLowContrast,
  detectScrollThrash,
  detectNoFocusIndicator,
  detectSmallTargets,
  detectSignals,
  detectUnlabeled,
  detectVagueLinks,
  detectAmbiguousLinks,
  detectAmbiguousButtons,
  detectVagueButtons,
  detectVagueFields,
  detectVagueTitles,
  detectSharedTitles,
  isVagueTitle,
  isVagueFieldName,
  detectAmbiguousChoices,
  detectVagueChoices,
  detectFilenameNames,
  detectUrlNames,
  detectSymbolNames,
  detectLongNames,
  detectTruncatedNames,
  detectRepeatedNames,
  detectShoutingNames,
  isShoutingName,
  detectSpelledNames,
  isRepeatedName,
  isSpelledName,
  isTruncatedName,
  isLongName,
  isFileNameName,
  isUrlName,
  isSymbolName,
  isVagueChoiceName,
  detectAmbiguousFields,
  detectLockedFields,
  detectNoRole,
  detectEmptyLinks,
  detectUnannouncedFiles,
  detectNewWindows,
  announcesNewWindow,
  unannouncedFileType,
  isEmptyHref,
  detectDisabledClicks,
  detectSilentValidations,
  detectUnexplainedInvalid,
  detectLostInput,
  detectAlteredInput,
  detectRevertedChoices,
  detectUnmarkedRequired,
  namesRequirement,
  isVagueLinkText,
  type Action,
  type RecordedEffect,
  type Trajectory,
  type TrajectoryStep,
} from '../src/index.js';

const T0 = Date.parse('2026-12-07T10:00:00.000Z');

function effect(kind: RecordedEffect['kind'], newMessages: string[] = []): RecordedEffect {
  return {
    kind,
    evidence: {
      urlBefore: 'http://x/a',
      urlAfter: 'http://x/a',
      navigations: 0,
      mutations: 0,
      inputEvents: 0,
      requests: 0,
      hashDistance: 0,
      scrollBefore: 0,
      scrollAfter: 0,
      newMessages,
    },
    messages: newMessages,
  };
}

interface StepSpec {
  action: Action;
  at?: number;
  hash?: string;
  url?: string;
  title?: string;
  effect?: RecordedEffect;
  durationMs?: number;
  ok?: boolean;
}

function session(specs: StepSpec[], over: Partial<Trajectory> = {}): Trajectory {
  const steps: TrajectoryStep[] = specs.map((s, index) => ({
    index,
    url: s.url ?? 'http://x/a',
    title: s.title ?? 't',
    screenshot: `s/step-${String(index)}.png`,
    viewport: { width: 100, height: 100 },
    scrollY: 0,
    marks: [
      { mark: 0, tag: 'button', role: 'button', name: 'Continue', state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#go' },
      { mark: 1, tag: 'a', role: 'link', name: 'Home', state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#home' },
    ],
    action: s.action,
    outcome: { ok: s.ok ?? true, detail: 'ok' },
    ...(s.effect ? { effect: s.effect } : {}),
    stateHash: s.hash ?? `h${String(index)}`,
    startedAt: new Date(T0 + (s.at ?? index * 1000)).toISOString(),
    durationMs: s.durationMs ?? 100,
  }));
  return { version: 1, id: 's1', task: 't', startUrl: 'http://x/a', persona: 'novice', startedAt: new Date(T0).toISOString(), status: 'done', steps, ...over };
}

const click = (mark = 0, think = 'ok'): Action => ({ action: 'click', mark, think_aloud: think });
const scroll = (direction: 'up' | 'down'): Action => ({ action: 'scroll', direction, amount: 400, think_aloud: 'looking' });

describe('dead clicks', () => {
  it('flags only clicks that ran and had no effect', () => {
    const s = session([
      { action: click(), effect: effect('none') },
      { action: click(), effect: effect('navigation') },
      { action: click(), effect: effect('none'), ok: false },
      { action: scroll('down'), effect: effect('none') },
    ]);
    const out = detectDeadClicks(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'dead_click', steps: [0], target: { selector: '#go', name: 'Continue' } });
  });
});

describe('rage clicks', () => {
  it('needs 3 clicks on one element inside the window and reports one burst', () => {
    const s = session([
      { action: click(), at: 0 },
      { action: click(), at: 800 },
      { action: click(), at: 1600 },
      { action: click(), at: 2200 },
    ]);
    const out = detectRageClicks(s);
    expect(out).toHaveLength(1);
    expect(out[0]?.steps).toEqual([0, 1, 2, 3]);
    expect(out[0]?.detail).toContain('4 rapid clicks on button "Continue"');
  });

  it('ignores slow clicks and clicks spread over different elements', () => {
    expect(detectRageClicks(session([{ action: click(), at: 0 }, { action: click(), at: 3000 }, { action: click(), at: 6000 }]))).toEqual([]);
    expect(detectRageClicks(session([{ action: click(0), at: 0 }, { action: click(1), at: 100 }, { action: click(0), at: 200 }]))).toEqual([]);
  });

  it('reports two separate bursts separately', () => {
    const times = [0, 100, 200, 20000, 20100, 20200];
    const out = detectRageClicks(session(times.map((at) => ({ action: click(), at }))));
    expect(out.map((o) => o.steps)).toEqual([[0, 1, 2], [3, 4, 5]]);
  });
});

describe('backtracks and loops', () => {
  it('counts back() and a return to an earlier state once each', () => {
    const s = session([
      { action: click(), hash: 'A' },
      { action: click(), hash: 'B' },
      { action: { action: 'back', think_aloud: 'oops' }, hash: 'C' },
      { action: click(), hash: 'B' },
      { action: click(), hash: 'A' },
    ]);
    const out = detectBacktracks(s);
    expect(out.map((o) => o.steps)).toEqual([[2], [0, 4]]);
  });

  it('does not treat staying on the same state as a backtrack', () => {
    expect(detectBacktracks(session([{ action: click(), hash: 'A' }, { action: click(), hash: 'A' }]))).toEqual([]);
  });

  it('flags a state visited three times', () => {
    const s = session([
      { action: click(), hash: 'A' },
      { action: click(), hash: 'B' },
      { action: click(), hash: 'A' },
      { action: click(), hash: 'B' },
      { action: click(), hash: 'A' },
    ]);
    const out = detectLoops(s);
    expect(out).toHaveLength(1);
    expect(out[0]?.steps).toEqual([0, 2, 4]);
    expect(detectLoops(session([{ action: click(), hash: 'A' }, { action: click(), hash: 'A' }]))).toEqual([]);
  });
});

describe('scroll thrash', () => {
  it('needs alternating directions with nothing between', () => {
    const s = session([{ action: scroll('down') }, { action: scroll('up') }, { action: scroll('down') }, { action: click() }]);
    expect(detectScrollThrash(s).map((o) => o.steps)).toEqual([[0, 1, 2]]);
  });

  it('does not flag steady scrolling or an interrupted sequence', () => {
    expect(detectScrollThrash(session([{ action: scroll('down') }, { action: scroll('down') }, { action: scroll('down') }]))).toEqual([]);
    expect(detectScrollThrash(session([{ action: scroll('down') }, { action: scroll('up') }, { action: click() }, { action: scroll('down') }]))).toEqual([]);
  });
});

describe('error repeats', () => {
  it('flags the second sighting of the same message once', () => {
    const s = session([
      { action: click(), effect: effect('validation', ['Password too short']) },
      { action: click(), effect: effect('validation', ['Email invalid']) },
      { action: click(), effect: effect('validation', ['Password too short']) },
      { action: click(), effect: effect('validation', ['Password too short']) },
    ]);
    const out = detectErrorRepeats(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'error_repeat', steps: [0, 2] });
  });
});

describe('error repeats on resubmission', () => {
  it('counts a message that stays on screen while the user submits again', () => {
    const shown = effect('validation', ['Password too short']);
    const again: RecordedEffect = { ...effect('dom-change'), messages: ['Password too short'] };
    const s = session([{ action: click(), effect: shown }, { action: click(), effect: again }]);
    expect(detectErrorRepeats(s).map((o) => o.steps)).toEqual([[0, 1]]);
  });

  it('ignores a visible message when the click had no effect or was not a click', () => {
    const shown = effect('validation', ['Password too short']);
    const idle: RecordedEffect = { ...effect('none'), messages: ['Password too short'] };
    const typed: RecordedEffect = { ...effect('input'), messages: ['Password too short'] };
    expect(detectErrorRepeats(session([{ action: click(), effect: shown }, { action: click(), effect: idle }]))).toEqual([]);
    const type: Action = { action: 'type', mark: 0, text: 'x', think_aloud: 'typing' };
    expect(detectErrorRepeats(session([{ action: click(), effect: shown }, { action: type, effect: typed }]))).toEqual([]);
  });
});

describe('dwell', () => {
  it('needs both confusion and an above-median step', () => {
    const confused = 'Hmm, I am not sure where to go';
    const s = session([
      { action: click(0, confused), durationMs: 5000 },
      { action: click(0, 'Clicking next'), durationMs: 6000 },
      { action: click(0, confused), durationMs: 100 },
      { action: click(0, 'fine'), durationMs: 200 },
    ]);
    expect(detectDwell(s).map((o) => o.steps)).toEqual([[0]]);
  });

  it('is silent for a single step', () => {
    expect(detectDwell(session([{ action: click(0, 'I am confused'), durationMs: 9000 }]))).toEqual([]);
  });
});

describe('give up', () => {
  it('reports give_up and budget exhaustion with the reason', () => {
    const a = detectGiveUp(session([{ action: click() }], { status: 'gave_up', endReason: 'cannot find invite' }));
    expect(a[0]).toMatchObject({ kind: 'give_up', steps: [0], detail: 'gave up: cannot find invite' });
    expect(detectGiveUp(session([{ action: click() }], { status: 'budget' }))[0]?.detail).toBe('ran out of budget');
    expect(detectGiveUp(session([{ action: click() }], { status: 'done' }))).toEqual([]);
  });

  it('does not invent a step for an empty session', () => {
    expect(detectGiveUp(session([], { status: 'gave_up' }))[0]?.steps).toEqual([]);
  });
});

describe('retyped fields', () => {
  const typeInto = (mark: number, text = 'x'): Action => ({ action: 'type', mark, text, think_aloud: 'typing' });

  it('flags a field typed into 3 times on one page, once, with every step', () => {
    const s = session([
      { action: typeInto(0, 'a') },
      { action: click(1) },
      { action: typeInto(0, 'ab') },
      { action: typeInto(0, 'abc') },
      { action: typeInto(0, 'abcd') },
    ]);
    const found = detectRetypes(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'retype', steps: [0, 2, 3, 4], weight: 2, target: { role: 'button', name: 'Continue', selector: '#go' } });
    expect(found[0]?.detail).toBe('button "Continue" was typed into 4 times');
  });

  it('needs the minimum number of entries and honours the option', () => {
    const twice = session([{ action: typeInto(0) }, { action: typeInto(0) }]);
    expect(detectRetypes(twice)).toEqual([]);
    expect(detectRetypes(twice, { ...DEFAULTS, retypes: 2 })).toHaveLength(1);
    expect(detectSignals(twice, { retypes: 2 }).map((x) => x.kind)).toEqual(['retype']);
  });

  it('counts only entries that ran, and keeps fields and pages apart', () => {
    const failed = session([{ action: typeInto(0) }, { action: typeInto(0), ok: false }, { action: typeInto(0) }]);
    expect(detectRetypes(failed)).toEqual([]);
    const pages = session([
      { action: typeInto(0), url: 'http://x/a' },
      { action: typeInto(0), url: 'http://x/b' },
      { action: typeInto(0), url: 'http://x/a' },
      { action: typeInto(1), url: 'http://x/a' },
    ]);
    expect(detectRetypes(pages)).toEqual([]);
  });
});

describe('unlabeled controls', () => {
  const unnamed = (s: Trajectory, name = '', role = 'button'): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({
      ...step,
      marks: step.marks.map((m) => (m.mark === 0 ? { ...m, name, role } : m)),
    })),
  });

  it('flags a control without an accessible name once per element, with every step', () => {
    const s = unnamed(session([{ action: click(0) }, { action: click(1) }, { action: click(0) }]));
    const found = detectUnlabeled(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'unlabeled', steps: [0, 2], weight: 2, target: { role: 'button', name: '', selector: '#go' } });
    expect(found[0]?.detail).toBe('button has no accessible name (#go)');
  });

  it('covers typing and selecting, and treats whitespace as no name', () => {
    const s = unnamed(
      session([
        { action: { action: 'type', mark: 0, text: 'a', think_aloud: 't' } },
        { action: { action: 'select', mark: 0, option: 'b', think_aloud: 't' } },
      ]),
      '  ',
      'textbox',
    );
    expect(detectUnlabeled(s)[0]).toMatchObject({ steps: [0, 1], target: { role: 'textbox' } });
  });

  it('ignores named controls, clickable containers, failed steps and controls that were never used', () => {
    expect(detectUnlabeled(session([{ action: click(0) }]))).toEqual([]);
    expect(detectUnlabeled(unnamed(session([{ action: click(0) }]), '', 'generic'))).toEqual([]);
    expect(detectUnlabeled(unnamed(session([{ action: click(0), ok: false }])))).toEqual([]);
    expect(detectUnlabeled(unnamed(session([{ action: click(1) }])))).toEqual([]);
  });

  it('keeps pages apart and is part of the session signals', () => {
    const s = unnamed(session([{ action: click(0), url: 'http://x/a' }, { action: click(0), url: 'http://x/b' }]));
    expect(detectUnlabeled(s)).toHaveLength(2);
    expect(detectSignals(unnamed(session([{ action: click(0) }]))).map((x) => x.kind)).toEqual(['unlabeled']);
  });
});

describe('missing focus indicators', () => {
  const unfocused = (s: Trajectory, flagged: number[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => (flagged.includes(step.index) ? { ...step, outcome: { ...step.outcome, noFocusIndicator: true } } : step)),
  });

  it('flags a control focused with Tab that showed no indicator, once per element with every step', () => {
    const s = unfocused(session([{ action: click(0) }, { action: click(1) }, { action: click(0) }]), [0, 2]);
    const found = detectNoFocusIndicator(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'no_focus_indicator', steps: [0, 2], weight: 2, target: { role: 'button', name: 'Continue', selector: '#go' } });
    expect(found[0]?.detail).toBe('button "Continue" shows no visible focus indicator (#go)');
  });

  it('ignores steps without the measurement, failed steps and keeps pages apart', () => {
    expect(detectNoFocusIndicator(session([{ action: click(0) }]))).toEqual([]);
    expect(detectNoFocusIndicator(unfocused(session([{ action: click(0), ok: false }]), [0]))).toEqual([]);
    const s = unfocused(session([{ action: click(0), url: 'http://x/a' }, { action: click(0), url: 'http://x/b' }]), [0, 1]);
    expect(detectNoFocusIndicator(s)).toHaveLength(2);
    expect(detectSignals(unfocused(session([{ action: click(0) }]), [0])).map((x) => x.kind)).toEqual(['no_focus_indicator']);
  });
});

describe('low contrast', () => {
  const withContrast = (specs: StepSpec[], mark: Record<string, unknown>): Trajectory => {
    const s = session(specs);
    const base = { mark: 0, tag: 'button', role: 'button', name: 'Continue', state: {}, box: { x: 0, y: 0, w: 80, h: 30 }, selector: '#go' };
    return { ...s, steps: s.steps.map((step) => ({ ...step, marks: [{ ...base, ...mark }] })) };
  };

  it('flags a used control whose text is under 4.5:1, once per element with every step', () => {
    const found = detectLowContrast(withContrast([{ action: click(0) }, { action: click(0), at: 9000 }], { contrast: 2.85 }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'low_contrast', steps: [0, 1], weight: 2, target: { role: 'button', name: 'Continue', selector: '#go' } });
    expect(found[0]?.detail).toBe('button "Continue" has text contrast 2.85:1, below the 4.5:1 minimum');
  });

  it('accepts exactly the minimum and applies 3:1 to large text', () => {
    expect(detectLowContrast(withContrast([{ action: click(0) }], { contrast: 4.5 }))).toEqual([]);
    expect(detectLowContrast(withContrast([{ action: click(0) }], { contrast: 3.2, largeText: true }))).toEqual([]);
    expect(detectLowContrast(withContrast([{ action: click(0) }], { contrast: 2.9, largeText: true }))[0]?.detail).toContain('below the 3:1 minimum');
  });

  it('skips unmeasured, disabled and failed steps, and honours the options', () => {
    expect(detectLowContrast(withContrast([{ action: click(0) }], {}))).toEqual([]);
    expect(detectLowContrast(withContrast([{ action: click(0) }], { contrast: 1.2, state: { disabled: true } }))).toEqual([]);
    expect(detectLowContrast(withContrast([{ action: click(0), ok: false }], { contrast: 1.2 }))).toEqual([]);
    expect(detectLowContrast(withContrast([{ action: scroll('down') }], { contrast: 1.2 }))).toEqual([]);
    const s = withContrast([{ action: click(0) }], { contrast: 5 });
    expect(detectLowContrast(s, { ...DEFAULTS, minContrast: 7 })).toHaveLength(1);
    expect(detectSignals(withContrast([{ action: click(0) }], { contrast: 2 })).map((x) => x.kind)).toEqual(['low_contrast']);
  });
});

describe('vague links', () => {
  const linkNamed = (s: Trajectory, name: string): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: step.marks.map((m) => (m.mark === 1 ? { ...m, name } : m)) })),
  });

  it('recognises stock phrases regardless of case, punctuation and spacing', () => {
    for (const name of ['Click here', 'READ MORE', 'Learn more...', 'more \u2192', '  Here. ', 'Read   more']) {
      expect(isVagueLinkText(name)).toBe(true);
    }
    for (const name of ['', 'Pricing', 'Read more about shipping', 'Home']) expect(isVagueLinkText(name)).toBe(false);
  });

  it('flags a followed link with a stock text once per element, with every step', () => {
    const s = linkNamed(session([{ action: click(1) }, { action: click(0) }, { action: click(1) }]), 'Click here');
    const found = detectVagueLinks(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'vague_link', steps: [0, 2], weight: 1, target: { role: 'link', name: 'Click here', selector: '#home' } });
    expect(found[0]?.detail).toBe('link "Click here" does not say where it leads (#home)');
  });

  it('ignores descriptive links, buttons with stock text, failed steps and links never followed', () => {
    expect(detectVagueLinks(session([{ action: click(1) }]))).toEqual([]);
    expect(detectVagueLinks(linkNamed(session([{ action: click(0) }]), 'Click here'))).toEqual([]);
    expect(detectVagueLinks(linkNamed(session([{ action: click(1), ok: false }]), 'Click here'))).toEqual([]);
    expect(detectVagueLinks(linkNamed(session([{ action: click(0) }]), 'More'))).toEqual([]);
  });

  it('keeps pages apart and is part of the session signals', () => {
    const s = linkNamed(session([{ action: click(1), url: 'http://x/a' }, { action: click(1), url: 'http://x/b' }]), 'More');
    expect(detectVagueLinks(s)).toHaveLength(2);
    expect(detectSignals(linkNamed(session([{ action: click(1) }]), 'More')).map((x) => x.kind)).toEqual(['vague_link']);
  });
});

describe('ambiguous links', () => {
  const link = (mark: number, name: string, href: string | undefined, selector: string) => ({
    mark,
    tag: 'a',
    role: 'link',
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector,
    ...(href === undefined ? {} : { href }),
  });
  const withLinks = (s: Trajectory, marks: ReturnType<typeof link>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks })),
  });
  const cards = [link(0, 'View details', '/a', '#a'), link(1, 'View Details.', '/b', '#b'), link(2, 'Pricing', '/p', '#p')];

  it('flags a followed link whose text another link with a different destination shares', () => {
    const s = withLinks(session([{ action: click(0) }, { action: click(0) }, { action: click(1) }]), cards);
    const found = detectAmbiguousLinks(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'ambiguous_link', steps: [0, 1], weight: 1, target: { name: 'View details', selector: '#a' } });
    expect(found[0]?.detail).toBe('link "View details" has the same text as 1 other link that goes elsewhere (#a)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores unique texts, shared destinations, fragments, stock phrases, missing hrefs and failed steps', () => {
    const run = (marks: ReturnType<typeof link>[], ok = true) => detectAmbiguousLinks(withLinks(session([{ action: click(0), ok }]), marks));
    expect(run(cards.slice(2))).toEqual([]);
    expect(run([link(0, 'More', '/a', '#a'), link(1, 'More', '/b', '#b')])).toEqual([]);
    expect(run([link(0, 'Docs', '/a', '#a'), link(1, 'Docs', 'http://x/a#top', '#b')])).toEqual([]);
    expect(run([link(0, 'Docs', '/a', '#a'), link(1, 'Docs', undefined, '#b')])).toEqual([]);
    expect(run([link(0, 'Docs', undefined, '#a'), link(1, 'Docs', '/b', '#b')])).toEqual([]);
    expect(run([link(0, '', '/a', '#a'), link(1, '', '/b', '#b')])).toEqual([]);
    expect(run(cards, false)).toEqual([]);
  });

  it('counts the other destinations and is part of the session signals', () => {
    const marks = [...cards, link(3, 'view details', '/c', '#c')];
    const found = detectAmbiguousLinks(withLinks(session([{ action: click(0) }]), marks));
    expect(found[0]?.detail).toContain('2 other links that go elsewhere');
    expect(detectSignals(withLinks(session([{ action: click(0) }]), cards)).map((x) => x.kind)).toContain('ambiguous_link');
  });
});

describe('ambiguous buttons', () => {
  const button = (mark: number, name: string, selector: string, role = 'button') => ({
    mark,
    tag: 'button',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector,
  });
  const withButtons = (s: Trajectory, marks: ReturnType<typeof button>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks })),
  });
  const rows = [button(0, 'Delete', '#r1'), button(1, 'delete.', '#r2'), button(2, 'Edit', '#e')];

  it('flags a clicked button whose name other buttons share, once per element and page', () => {
    const s = withButtons(session([{ action: click(0) }, { action: click(0) }, { action: click(1) }, { action: click(0), url: 'http://x/b' }]), rows);
    const found = detectAmbiguousButtons(s);
    expect(found).toHaveLength(3);
    expect(found[0]).toMatchObject({ kind: 'ambiguous_button', steps: [0, 1], weight: 1, target: { role: 'button', name: 'Delete', selector: '#r1' } });
    expect(found[0]?.detail).toBe('button "Delete" has the same name as 1 other button (#r1)');
    expect(found[1]?.steps).toEqual([2]);
    expect(found[2]?.steps).toEqual([3]);
  });

  it('counts every other button and is part of the session signals', () => {
    const marks = [...rows, button(3, 'DELETE', '#r3')];
    expect(detectAmbiguousButtons(withButtons(session([{ action: click(0) }]), marks))[0]?.detail).toContain('2 other buttons');
    expect(detectSignals(withButtons(session([{ action: click(0) }]), rows)).map((x) => x.kind)).toContain('ambiguous_button');
  });

  it('ignores unique names, unnamed buttons, other roles, failed clicks and other actions', () => {
    const run = (marks: ReturnType<typeof button>[], ok = true) => detectAmbiguousButtons(withButtons(session([{ action: click(0), ok }]), marks));
    expect(run([button(0, 'Edit', '#a'), button(1, 'Delete', '#b')])).toEqual([]);
    expect(run([button(0, '', '#a'), button(1, '', '#b')])).toEqual([]);
    expect(run([button(0, 'Open', '#a', 'link'), button(1, 'Open', '#b', 'link')])).toEqual([]);
    expect(run([button(0, 'Open', '#a'), button(1, 'Open', '#b', 'link')])).toEqual([]);
    expect(run(rows, false)).toEqual([]);
    expect(detectAmbiguousButtons(withButtons(session([{ action: scroll('down') }]), rows))).toEqual([]);
  });
});

describe('vague buttons', () => {
  const named = (s: Trajectory, name: string, role = 'button'): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({
      ...step,
      marks: step.marks.map((m) => (m.mark === 0 ? { ...m, role, name, selector: '#go' } : m)),
    })),
  });

  it('flags a clicked button whose name is a stock phrase, once per element and page', () => {
    const found = detectVagueButtons(named(session([{ action: click(0) }, { action: click(1) }, { action: click(0) }]), 'Click here!'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'vague_button', steps: [0, 2], weight: 1, target: { role: 'button', name: 'Click here!', selector: '#go' } });
    expect(found[0]?.detail).toBe('button "Click here!" does not say what it does (#go)');
  });

  it('ignores meaningful names, other roles, failed clicks and other actions', () => {
    expect(detectVagueButtons(named(session([{ action: click(0) }]), 'Submit'))).toEqual([]);
    expect(detectVagueButtons(named(session([{ action: click(0) }]), 'OK'))).toEqual([]);
    expect(detectVagueButtons(named(session([{ action: click(0) }]), 'Click here', 'link'))).toEqual([]);
    expect(detectVagueButtons(named(session([{ action: click(0), ok: false }]), 'Button'))).toEqual([]);
    expect(detectVagueButtons(named(session([{ action: scroll('down') }]), 'Button'))).toEqual([]);
  });

  it('keeps pages apart and is part of the session signals', () => {
    const s = named(session([{ action: click(0), url: 'http://x/a' }, { action: click(0), url: 'http://x/b' }]), 'Button');
    expect(detectVagueButtons(s)).toHaveLength(2);
    expect(detectSignals(named(session([{ action: click(0) }]), 'Press here')).map((x) => x.kind)).toEqual(['vague_button']);
  });
});

describe('vague fields', () => {
  const typed = (mark: number): Action => ({ action: 'type', mark, text: 'abc', think_aloud: 'typing' });
  const chosen = (mark: number): Action => ({ action: 'select', mark, option: 'one', think_aloud: 'choosing' });
  const named = (s: Trajectory, name: string, role = 'textbox'): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({
      ...step,
      marks: step.marks.map((m) => (m.mark === 0 ? { ...m, role, name, selector: '#f' } : m)),
    })),
  });

  it('recognises stock phrases and nothing else', () => {
    expect(isVagueFieldName('Text field')).toBe(true);
    expect(isVagueFieldName('Type here...')).toBe(true);
    expect(isVagueFieldName('  INPUT ')).toBe(true);
    expect(isVagueFieldName('Email address')).toBe(false);
    expect(isVagueFieldName('Number of guests')).toBe(false);
    expect(isVagueFieldName('')).toBe(false);
  });

  it('flags a typed or chosen field with a stock name, once per field and page', () => {
    const found = detectVagueFields(named(session([{ action: typed(0) }, { action: chosen(0) }, { action: typed(0) }]), 'Type here'));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'vague_field', steps: [0, 1, 2], weight: 1, target: { role: 'textbox', name: 'Type here', selector: '#f' } });
    expect(found[0]?.detail).toBe('textbox "Type here" does not say what to enter (#f)');
  });

  it('ignores meaningful and empty names, other roles, failed entries and clicks', () => {
    expect(detectVagueFields(named(session([{ action: typed(0) }]), 'Email'))).toEqual([]);
    expect(detectVagueFields(named(session([{ action: typed(0) }]), ''))).toEqual([]);
    expect(detectVagueFields(named(session([{ action: typed(0) }]), 'Input', 'button'))).toEqual([]);
    expect(detectVagueFields(named(session([{ action: typed(0), ok: false }]), 'Input'))).toEqual([]);
    expect(detectVagueFields(named(session([{ action: click(0) }]), 'Input'))).toEqual([]);
  });

  it('keeps pages apart and is part of the session signals', () => {
    const s = named(session([{ action: typed(0), url: 'http://x/a' }, { action: typed(0), url: 'http://x/b' }]), 'Input');
    expect(detectVagueFields(s)).toHaveLength(2);
    expect(detectSignals(named(session([{ action: typed(0) }]), 'Input')).map((x) => x.kind)).toEqual(['vague_field']);
  });
});

describe('vague page titles', () => {
  it('recognises blank, stock and address-only titles', () => {
    for (const title of ['', '   ', 'Untitled', 'untitled document', 'React App', 'Index.html', 'localhost:3000/a', 'http://localhost:3000/a', 'localhost']) {
      expect(isVagueTitle(title, 'http://localhost:3000/a'), title).toBe(true);
    }
    for (const title of ['Checkout', 'Shop - Cart (2 items)', 'Sign in to Acme']) {
      expect(isVagueTitle(title, 'http://localhost:3000/a'), title).toBe(false);
    }
  });

  it('flags a page once, listing every step on it', () => {
    const found = detectVagueTitles(session([{ action: click(), title: 'Untitled' }, { action: scroll('down'), title: 'Untitled' }, { action: click(), title: 'Untitled' }]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'vague_title', steps: [0, 1, 2], weight: 1 });
    expect(found[0]?.target).toBeUndefined();
    expect(found[0]?.detail).toBe('page /a is titled "Untitled", which does not say what it is');
  });

  it('says so when the title is empty and keeps pages apart', () => {
    const found = detectVagueTitles(session([{ action: click(), title: '', url: 'http://x/a' }, { action: click(), title: 'Cart', url: 'http://x/b' }, { action: click(), title: 'Page', url: 'http://x/c' }]));
    expect(found.map((f) => [f.steps, f.detail])).toEqual([
      [[0], 'page /a has no title'],
      [[2], 'page /c is titled "Page", which does not say what it is'],
    ]);
  });

  it('judges a page by the first title seen and skips steps that failed to run', () => {
    expect(detectVagueTitles(session([{ action: click(), title: 'Cart' }, { action: click(), title: '' }]))).toEqual([]);
    expect(detectVagueTitles(session([{ action: click(), title: '', ok: false }]))).toEqual([]);
  });

  it('is part of the session signals', () => {
    expect(detectSignals(session([{ action: click(), title: '' }])).map((x) => x.kind)).toEqual(['vague_title']);
  });
});

describe('shared page titles', () => {
  it('flags every page that shares a title and names the others', () => {
    const found = detectSharedTitles(
      session([
        { action: click(), title: 'Acme Shop', url: 'http://x/a' },
        { action: click(), title: 'acme  shop ', url: 'http://x/b' },
        { action: click(), title: 'Cart', url: 'http://x/c' },
        { action: scroll('down'), title: 'Acme Shop', url: 'http://x/b' },
      ]),
    );
    expect(found.map((f) => [f.kind, f.steps, f.weight, f.detail])).toEqual([
      ['shared_title', [0], 1, 'page /a has the same title "Acme Shop" as /b'],
      ['shared_title', [1, 3], 1, 'page /b has the same title "acme  shop" as /a'],
    ]);
    expect(found[0]?.target).toBeUndefined();
  });

  it('leaves unique titles, one page and the same page revisited alone', () => {
    expect(detectSharedTitles(session([{ action: click(), title: 'Cart', url: 'http://x/a' }, { action: click(), title: 'Pay', url: 'http://x/b' }]))).toEqual([]);
    expect(detectSharedTitles(session([{ action: click(), title: 'Cart', url: 'http://x/a?x=1' }, { action: click(), title: 'Cart', url: 'http://x/a?x=2' }]))).toEqual([]);
  });

  it('leaves blank and stock titles to vague_title and skips failed steps', () => {
    expect(detectSharedTitles(session([{ action: click(), title: '', url: 'http://x/a' }, { action: click(), title: '', url: 'http://x/b' }]))).toEqual([]);
    expect(detectSharedTitles(session([{ action: click(), title: 'Untitled', url: 'http://x/a' }, { action: click(), title: 'Untitled', url: 'http://x/b' }]))).toEqual([]);
    expect(detectSharedTitles(session([{ action: click(), title: 'Shop', url: 'http://x/a' }, { action: click(), title: 'Shop', url: 'http://x/b', ok: false }]))).toEqual([]);
  });

  it('is part of the session signals', () => {
    const kinds = detectSignals(session([{ action: click(), title: 'Shop', url: 'http://x/a' }, { action: click(), title: 'Shop', url: 'http://x/b' }])).map((x) => x.kind);
    expect(kinds).toContain('shared_title');
  });
});

describe('ambiguous fields', () => {
  const field = (mark: number, name: string, selector: string, role = 'textbox') => ({
    mark,
    tag: 'input',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector,
  });
  const withFields = (s: Trajectory, marks: ReturnType<typeof field>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks })),
  });
  const typeInto = (mark: number): Action => ({ action: 'type', mark, text: 'x', think_aloud: 't' });
  const choose = (mark: number): Action => ({ action: 'select', mark, option: 'b', think_aloud: 't' });
  const fields = [field(0, 'Address', '#ship'), field(1, 'address:', '#bill'), field(2, 'City', '#city')];

  it('flags a field whose name other fields share, once per element and page', () => {
    const s = withFields(session([{ action: typeInto(0) }, { action: choose(0) }, { action: typeInto(1) }, { action: typeInto(0), url: 'http://x/b' }]), fields);
    const found = detectAmbiguousFields(s);
    expect(found).toHaveLength(3);
    expect(found[0]).toMatchObject({ kind: 'ambiguous_field', steps: [0, 1], weight: 1, target: { role: 'textbox', name: 'Address', selector: '#ship' } });
    expect(found[0]?.detail).toBe('textbox "Address" has the same name as 1 other field (#ship)');
    expect(found[1]?.steps).toEqual([2]);
    expect(found[2]?.steps).toEqual([3]);
  });

  it('counts fields of other field roles and is part of the session signals', () => {
    const marks = [...fields, field(3, 'Address', '#c', 'combobox')];
    expect(detectAmbiguousFields(withFields(session([{ action: typeInto(0) }]), marks))[0]?.detail).toContain('2 other fields');
    expect(detectSignals(withFields(session([{ action: typeInto(0) }]), fields)).map((x) => x.kind)).toContain('ambiguous_field');
  });

  it('ignores unique names, unnamed fields, other roles, failed steps and clicks', () => {
    const run = (marks: ReturnType<typeof field>[], ok = true, action = typeInto(0)) => detectAmbiguousFields(withFields(session([{ action, ok }]), marks));
    expect(run([field(0, 'City', '#a'), field(1, 'Address', '#b')])).toEqual([]);
    expect(run([field(0, '', '#a'), field(1, '', '#b')])).toEqual([]);
    expect(run([field(0, 'Go', '#a', 'button'), field(1, 'Go', '#b', 'button')])).toEqual([]);
    expect(run([field(0, 'Go', '#a'), field(1, 'Go', '#b', 'button')])).toEqual([]);
    expect(run(fields, false)).toEqual([]);
    expect(run(fields, true, click(0))).toEqual([]);
  });
});

describe('ambiguous choices', () => {
  const choice = (mark: number, name: string, selector: string, role = 'checkbox') => ({
    mark,
    tag: 'input',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector,
  });
  const withChoices = (s: Trajectory, marks: ReturnType<typeof choice>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks })),
  });
  const choices = [choice(0, 'Yes', '#a'), choice(1, 'yes ', '#b', 'radio'), choice(2, 'No', '#c')];

  it('flags a choice whose name other choices share, once per element and page', () => {
    const s = withChoices(session([{ action: click(0) }, { action: click(0) }, { action: click(1) }, { action: click(0), url: 'http://x/b' }]), choices);
    const found = detectAmbiguousChoices(s);
    expect(found).toHaveLength(3);
    expect(found[0]).toMatchObject({ kind: 'ambiguous_choice', steps: [0, 1], weight: 1, target: { role: 'checkbox', name: 'Yes', selector: '#a' } });
    expect(found[0]?.detail).toBe('checkbox "Yes" has the same name as 1 other choice (#a)');
    expect(found[1]?.steps).toEqual([2]);
    expect(found[2]?.steps).toEqual([3]);
  });

  it('counts switches and is part of the session signals', () => {
    const marks = [...choices, choice(3, 'Yes', '#d', 'switch')];
    expect(detectAmbiguousChoices(withChoices(session([{ action: click(0) }]), marks))[0]?.detail).toContain('2 other choices');
    expect(detectSignals(withChoices(session([{ action: click(0) }]), choices)).map((x) => x.kind)).toContain('ambiguous_choice');
  });

  it('ignores unique names, unnamed choices, other roles, failed steps and typing', () => {
    const run = (marks: ReturnType<typeof choice>[], ok = true, action: Action = click(0)) => detectAmbiguousChoices(withChoices(session([{ action, ok }]), marks));
    expect(run([choice(0, 'Yes', '#a'), choice(1, 'No', '#b')])).toEqual([]);
    expect(run([choice(0, '', '#a'), choice(1, '', '#b')])).toEqual([]);
    expect(run([choice(0, 'Go', '#a', 'button'), choice(1, 'Go', '#b', 'button')])).toEqual([]);
    expect(run([choice(0, 'Go', '#a'), choice(1, 'Go', '#b', 'button')])).toEqual([]);
    expect(run(choices, false)).toEqual([]);
    expect(run(choices, true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
  });
});

describe('locked fields', () => {
  const field = (mark: number, selector: string, state: Record<string, boolean>, role = 'textbox') => ({
    mark,
    tag: 'input',
    role,
    name: 'Email',
    state,
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector,
  });
  const withFields = (s: Trajectory, marks: ReturnType<typeof field>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks })),
  });
  const typeInto = (mark: number): Action => ({ action: 'type', mark, text: 'x', think_aloud: 't' });
  const choose = (mark: number): Action => ({ action: 'select', mark, option: 'b', think_aloud: 't' });

  it('flags typing into a disabled or read-only field, once per element and page', () => {
    const marks = [field(0, '#a', { readonly: true }), field(1, '#b', { disabled: true })];
    const s = withFields(session([{ action: typeInto(0) }, { action: choose(0) }, { action: typeInto(1) }, { action: typeInto(0), url: 'http://x/b' }]), marks);
    const found = detectLockedFields(s);
    expect(found).toHaveLength(3);
    expect(found[0]).toMatchObject({ kind: 'locked_field', steps: [0, 1], weight: 2, target: { role: 'textbox', name: 'Email', selector: '#a' } });
    expect(found[0]?.detail).toBe('textbox "Email" is read-only but was edited (#a)');
    expect(found[1]?.detail).toBe('textbox "Email" is disabled but was edited (#b)');
    expect(found[2]?.steps).toEqual([3]);
  });

  it('counts attempts that failed to run, and is part of the session signals', () => {
    const s = withFields(session([{ action: typeInto(0), ok: false }]), [field(0, '#a', { disabled: true })]);
    expect(detectLockedFields(s)[0]?.steps).toEqual([0]);
    expect(detectSignals(s).map((x) => x.kind)).toContain('locked_field');
  });

  it('ignores editable fields, other roles and clicks', () => {
    const run = (marks: ReturnType<typeof field>[], action = typeInto(0)) => detectLockedFields(withFields(session([{ action }]), marks));
    expect(run([field(0, '#a', {})])).toEqual([]);
    expect(run([field(0, '#a', { readonly: false, disabled: false })])).toEqual([]);
    expect(run([field(0, '#a', { disabled: true }, 'button')])).toEqual([]);
    expect(run([field(0, '#a', { disabled: true })], click(0))).toEqual([]);
  });
});

describe('toggles that are flipped again and again', () => {
  const asCheckbox = (s: Trajectory, role = 'checkbox'): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({
      ...step,
      marks: step.marks.map((m) => (m.mark === 0 ? { ...m, tag: 'input', role, name: 'Subscribe', selector: '#sub' } : m)),
    })),
  });

  it('flags a checkbox or switch clicked three times on a page, listing every click', () => {
    const found = detectToggleFlips(asCheckbox(session([{ action: click(0) }, { action: click(1) }, { action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }])));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'toggle_flip', steps: [0, 2, 3], weight: 2, target: { role: 'checkbox', name: 'Subscribe', selector: '#sub' } });
    expect(found[0]?.detail).toBe('checkbox "Subscribe" was flipped 3 times (#sub)');
    expect(detectToggleFlips(asCheckbox(session([{ action: click(0) }, { action: click(0) }, { action: click(0) }]), 'switch'))).toHaveLength(1);
  });

  it('ignores two flips, failed clicks, other roles and other actions, and is part of the session signals', () => {
    expect(detectToggleFlips(asCheckbox(session([{ action: click(0) }, { action: click(0) }])))).toEqual([]);
    expect(detectToggleFlips(asCheckbox(session([{ action: click(0) }, { action: click(0) }, { action: click(0), ok: false }])))).toEqual([]);
    expect(detectToggleFlips(session([{ action: click(0) }, { action: click(0) }, { action: click(0) }]))).toEqual([]);
    const three = asCheckbox(session([{ action: click(0) }, { action: click(0) }, { action: click(0) }]));
    expect(detectSignals(three).map((x) => x.kind)).toContain('toggle_flip');
  });
});

describe('toggles that do not toggle', () => {
  interface Seen {
    checked?: boolean;
    expanded?: boolean;
    disabled?: boolean;
  }
  /** One step per entry: the toggle `#sub` (mark 0) as it looks on that step, plus what the step does. */
  const toggles = (seen: Seen[], role = 'checkbox', over: Partial<StepSpec>[] = []): Trajectory => {
    const base = session(seen.map((_, i) => ({ action: click(0), ...(over[i] ?? {}) })));
    return {
      ...base,
      steps: base.steps.map((step, i) => ({
        ...step,
        marks: step.marks.map((m) => (m.mark === 0 ? { ...m, tag: 'input', role, name: 'Subscribe', selector: '#sub', state: seen[i] ?? {} } : m)),
      })),
    };
  };

  it('flags a click after which the checkbox or switch looks the same, one signal listing every such click', () => {
    const found = detectStuckToggles(toggles([{ checked: false }, { checked: false }, { checked: false }, { checked: true }]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'stuck_toggle', steps: [0, 1], weight: 2, target: { role: 'checkbox', name: 'Subscribe', selector: '#sub' } });
    expect(found[0]?.detail).toBe('checkbox "Subscribe" did not change state when clicked (checked=false, #sub)');
    expect(detectStuckToggles(toggles([{ checked: true }, { checked: true }], 'switch'))).toHaveLength(1);
  });

  it('flags a disclosure that does not open or close', () => {
    const found = detectStuckToggles(toggles([{ expanded: false }, { expanded: false }], 'button'));
    expect(found.map((f) => f.detail)).toEqual(['button "Subscribe" did not change state when clicked (expanded=false, #sub)']);
  });

  it('ignores controls that did change, radios, disabled controls, stateless controls, failed clicks, the last step and page changes', () => {
    expect(detectStuckToggles(toggles([{ checked: false }, { checked: true }, { checked: false }]))).toEqual([]);
    expect(detectStuckToggles(toggles([{ checked: true }, { checked: true }], 'radio'))).toEqual([]);
    expect(detectStuckToggles(toggles([{}, {}], 'button'))).toEqual([]);
    expect(detectStuckToggles(toggles([{ checked: false }, { checked: false }], 'checkbox', [{ ok: false }]))).toEqual([]);
    expect(detectStuckToggles(toggles([{ checked: false }]))).toEqual([]);
    expect(detectStuckToggles(toggles([{ checked: false }, { checked: false }], 'checkbox', [{}, { url: 'http://x/b' }]))).toEqual([]);
    const disabled = toggles([{ checked: false, disabled: true }, { checked: false }]);
    expect(detectStuckToggles(disabled)).toEqual([]);
    expect(detectSignals(toggles([{ checked: false }, { checked: false }])).map((x) => x.kind)).toContain('stuck_toggle');
  });
});

describe('clickable elements without a role', () => {
  const generic = (s: Trajectory): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({
      ...step,
      marks: step.marks.map((m) => (m.mark === 0 ? { ...m, tag: 'div', role: 'generic', name: 'Buy now', selector: '.buy' } : m)),
    })),
  });

  it('flags clicks on a role-less element once per element and page, listing every click', () => {
    const found = detectNoRole(generic(session([{ action: click(0) }, { action: click(0) }, { action: click(1) }, { action: click(0), url: 'http://x/b' }])));
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'no_role', steps: [0, 1], weight: 1, target: { role: 'generic', name: 'Buy now', selector: '.buy' } });
    expect(found[0]?.detail).toBe('generic "Buy now" is clickable but has no role (.buy)');
    expect(found[1]?.steps).toEqual([3]);
  });

  it('ignores controls with a role, failed clicks and other actions', () => {
    expect(detectNoRole(session([{ action: click(0) }, { action: click(1) }]))).toEqual([]);
    expect(detectNoRole(generic(session([{ action: click(0), ok: false }])))).toEqual([]);
    expect(detectNoRole(generic(session([{ action: scroll('down') }])))).toEqual([]);
  });

  it('is part of the session signals', () => {
    expect(detectSignals(generic(session([{ action: click(0) }]))).map((x) => x.kind)).toContain('no_role');
  });
});

describe('links that go nowhere', () => {
  const link = (href: string | undefined, over: { role?: string } = {}) => ({
    mark: 0,
    tag: 'a',
    role: over.role ?? 'link',
    name: 'Save',
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '.save',
    ...(href === undefined ? {} : { href }),
  });
  const withMark = (s: Trajectory, mark: ReturnType<typeof link>): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: [mark] })),
  });

  it('recognises hrefs that lead nowhere', () => {
    for (const href of ['', '#', '  # ', 'javascript:void(0)', 'JavaScript:;']) expect(isEmptyHref(href)).toBe(true);
    for (const href of ['#pricing', '/a', 'https://x.test/', 'mailto:a@b.c', undefined]) expect(isEmptyHref(href)).toBe(false);
  });

  it('flags clicks on such a link once per element and page, listing every click', () => {
    const s = withMark(session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]), link('#'));
    const found = detectEmptyLinks(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'empty_link', steps: [0, 1], weight: 2, target: { role: 'link', name: 'Save', selector: '.save' } });
    expect(found[0]?.detail).toBe('link "Save" links to "#", which goes nowhere (.save)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores real addresses, non-links, failed clicks and other actions', () => {
    expect(detectEmptyLinks(withMark(session([{ action: click(0) }]), link('#pricing')))).toEqual([]);
    expect(detectEmptyLinks(withMark(session([{ action: click(0) }]), link('#', { role: 'button' })))).toEqual([]);
    expect(detectEmptyLinks(withMark(session([{ action: click(0), ok: false }]), link('#')))).toEqual([]);
    expect(detectEmptyLinks(withMark(session([{ action: scroll('down') }]), link('#')))).toEqual([]);
  });

  it('is part of the session signals', () => {
    expect(detectSignals(withMark(session([{ action: click(0) }]), link('javascript:void(0)'))).map((x) => x.kind)).toContain('empty_link');
  });
});

describe('links that open a file without saying so', () => {
  const link = (href: string | undefined, name: string, over: { role?: string } = {}) => ({
    mark: 0,
    tag: 'a',
    role: over.role ?? 'link',
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '.report',
    ...(href === undefined ? {} : { href }),
  });
  const withMark = (s: Trajectory, mark: ReturnType<typeof link>): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: [mark] })),
  });

  it('names the file type only when the link text does not announce it', () => {
    expect(unannouncedFileType('/files/report.pdf', 'Annual report')).toBe('pdf');
    expect(unannouncedFileType('https://x.test/a/Budget.XLSX?v=2#top', 'Budget')).toBe('xlsx');
    expect(unannouncedFileType('/deck.pptx', 'Slides for the talk')).toBeUndefined();
    expect(unannouncedFileType('/data.csv', 'All the numbers')).toBe('csv');
    expect(unannouncedFileType('/all.zip', 'Everything')).toBe('zip');
    for (const [href, name] of [
      ['/r.pdf', 'Annual report (PDF, 2 MB)'],
      ['/r.docx', 'Contract in Word format'],
      ['/r.xls', 'Excel sheet'],
      ['/r.csv', 'Spreadsheet of results'],
      ['/r.zip', 'Download everything'],
      ['/r.pdf', 'Get the file'],
    ] as const) {
      expect(unannouncedFileType(href, name)).toBeUndefined();
    }
    for (const href of ['/pricing', '/index.html', '/a.tar.gz', '/pdf', '/docs/', 'mailto:a@b.c', '', undefined]) {
      expect(unannouncedFileType(href, 'Annual report')).toBeUndefined();
    }
  });

  it('flags clicks once per element and page, listing every click', () => {
    const s = withMark(session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]), link('/files/report.pdf', 'Annual report'));
    const found = detectUnannouncedFiles(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'unannounced_file', steps: [0, 1], weight: 1, target: { role: 'link', name: 'Annual report', selector: '.report' } });
    expect(found[0]?.detail).toBe('link "Annual report" opens a .pdf file without saying so (.report)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores announced files, non-links, failed clicks and other actions', () => {
    expect(detectUnannouncedFiles(withMark(session([{ action: click(0) }]), link('/r.pdf', 'Annual report (PDF)')))).toEqual([]);
    expect(detectUnannouncedFiles(withMark(session([{ action: click(0) }]), link('/r.pdf', 'Annual report', { role: 'button' })))).toEqual([]);
    expect(detectUnannouncedFiles(withMark(session([{ action: click(0), ok: false }]), link('/r.pdf', 'Annual report')))).toEqual([]);
    expect(detectUnannouncedFiles(withMark(session([{ action: scroll('down') }]), link('/r.pdf', 'Annual report')))).toEqual([]);
  });

  it('is part of the session signals', () => {
    expect(detectSignals(withMark(session([{ action: click(0) }]), link('/r.pdf', 'Annual report'))).map((x) => x.kind)).toContain('unannounced_file');
  });
});

describe('new windows', () => {
  const link = (name: string, newWindow: boolean | undefined, over: { role?: string } = {}) => ({
    mark: 0,
    tag: 'a',
    role: over.role ?? 'link',
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '.terms',
    ...(newWindow === undefined ? {} : { newWindow }),
  });
  const withMark = (s: Trajectory, mark: ReturnType<typeof link>): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: [mark] })),
  });

  it('recognises link text that announces a new window', () => {
    for (const name of ['Terms (opens in a new tab)', 'Help - new window', 'External link: docs', 'Opens in new window', 'Popup help']) expect(announcesNewWindow(name)).toBe(true);
    for (const name of ['Terms', 'Newsletter', 'Windows 11 guide']) expect(announcesNewWindow(name)).toBe(false);
  });

  it('flags clicks once per element and page, listing every click', () => {
    const s = withMark(session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]), link('Terms', true));
    const found = detectNewWindows(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'new_window', steps: [0, 1], weight: 1, target: { role: 'link', name: 'Terms', selector: '.terms' } });
    expect(found[0]?.detail).toBe('link "Terms" opens in a new window without saying so (.terms)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores announced links, same-window links, non-links, failed clicks and other actions', () => {
    expect(detectNewWindows(withMark(session([{ action: click(0) }]), link('Terms (opens in a new tab)', true)))).toEqual([]);
    expect(detectNewWindows(withMark(session([{ action: click(0) }]), link('Terms', undefined)))).toEqual([]);
    expect(detectNewWindows(withMark(session([{ action: click(0) }]), link('Terms', false)))).toEqual([]);
    expect(detectNewWindows(withMark(session([{ action: click(0) }]), link('Terms', true, { role: 'button' })))).toEqual([]);
    expect(detectNewWindows(withMark(session([{ action: click(0), ok: false }]), link('Terms', true)))).toEqual([]);
    expect(detectNewWindows(withMark(session([{ action: scroll('down') }]), link('Terms', true)))).toEqual([]);
  });

  it('is part of the session signals', () => {
    expect(detectSignals(withMark(session([{ action: click(0) }]), link('Terms', true))).map((x) => x.kind)).toContain('new_window');
  });
});

describe('silent validation', () => {
  const field = (mark: number, name: string, state: object = { required: true }, role = 'textbox') => ({
    mark, tag: 'input', role, name, state, box: { x: 0, y: 0, w: 1, h: 1 }, selector: `#f${String(mark)}`,
  });
  const submit = { mark: 0, tag: 'button', role: 'button', name: 'Pay', state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#pay' };
  const withMarks = (s: Trajectory, marks: ReturnType<typeof field>[]): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: [submit, ...marks] })),
  });
  const none = effect('none');

  it('flags a button click that did nothing while required fields were empty, once per button and page', () => {
    const s = withMarks(
      session([{ action: click(0), effect: none }, { action: click(0), effect: none }, { action: click(0), effect: none, url: 'http://x/b' }]),
      [field(1, 'Email'), field(2, 'Card', { required: true, value: '' }), field(3, 'Terms', { required: true, checked: false }, 'checkbox')],
    );
    const found = detectSilentValidations(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'silent_validation', steps: [0, 1], weight: 3, target: { role: 'button', name: 'Pay', selector: '#pay' } });
    expect(found[0]?.detail).toBe('button "Pay" was clicked with required "Email", "Card", "Terms" empty and gave no message (#pay)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('says how many more fields are empty beyond three', () => {
    const s = withMarks(session([{ action: click(0), effect: none }]), [1, 2, 3, 4, 5].map((n) => field(n, `F${String(n)}`)));
    expect(detectSilentValidations(s)[0]?.detail).toContain('"F1", "F2", "F3" and 2 more empty');
  });

  it('replaces the dead click it explains, and leaves other dead clicks alone', () => {
    const s = withMarks(session([{ action: click(0), effect: none }]), [field(1, 'Email')]);
    const kinds = detectSignals(s).map((x) => x.kind);
    expect(kinds).toContain('silent_validation');
    expect(kinds).not.toContain('dead_click');
    const plain = session([{ action: click(0), effect: none }]);
    expect(detectSignals(plain).map((x) => x.kind)).toContain('dead_click');
  });

  it('ignores filled, optional, disabled and read-only fields, messages shown, links, failed clicks and other actions', () => {
    const calls = (s: Trajectory) => detectSilentValidations(s);
    expect(calls(withMarks(session([{ action: click(0), effect: none }]), [field(1, 'A', { required: true, value: 'x' }), field(2, 'B', {}), field(3, 'C', { required: true, disabled: true }), field(4, 'D', { required: true, readonly: true }), field(5, 'E', { required: true, checked: true }, 'checkbox')]))).toEqual([]);
    expect(calls(withMarks(session([{ action: click(0), effect: effect('validation', ['Email is required']) }]), [field(1, 'Email')]))).toEqual([]);
    expect(calls(withMarks(session([{ action: click(1), effect: none }]), [field(2, 'Email')]))).toEqual([]);
    expect(calls(withMarks(session([{ action: click(0), effect: none, ok: false }]), [field(1, 'Email')]))).toEqual([]);
    expect(calls(withMarks(session([{ action: scroll('down'), effect: none }]), [field(1, 'Email')]))).toEqual([]);
  });
});

describe('unexplained invalid fields', () => {
  const email = (invalid: boolean) => ({ mark: 2, tag: 'input', role: 'textbox', name: 'Phone', state: invalid ? { invalid: true } : {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#phone' });
  const type = (mark = 2): Action => ({ action: 'type', mark, text: '555', think_aloud: 'trying' });
  const build = (specs: StepSpec[], states: boolean[]): Trajectory => {
    const s = session(specs);
    return { ...s, steps: s.steps.map((step, i) => ({ ...step, marks: [...step.marks, email(states[i] ?? false)] })) };
  };

  it('flags a field entered twice that stayed invalid, once per field and page, listing every entry', () => {
    const s = build([{ action: type(), effect: effect('input') }, { action: type(), effect: effect('input') }, { action: type(), effect: effect('input') }, { action: click(0) }], [false, true, true, true]);
    const found = detectUnexplainedInvalid(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'unexplained_invalid', steps: [0, 1, 2], weight: 3, target: { role: 'textbox', name: 'Phone', selector: '#phone' } });
    expect(found[0]?.detail).toBe('textbox "Phone" was entered 3 times and stayed invalid without saying why (#phone)');
  });

  it('needs two such entries and ignores entries that showed a message', () => {
    expect(detectUnexplainedInvalid(build([{ action: type() }, { action: click(0) }], [false, true]))).toEqual([]);
    const withMessage = build([{ action: type(), effect: effect('validation', ['Use 10 digits']) }, { action: type(), effect: effect('validation', ['Use 10 digits']) }, { action: click(0) }], [false, true, true]);
    expect(detectUnexplainedInvalid(withMessage)).toEqual([]);
  });

  it('ignores valid fields, failed entries, entries on the last step and a page change', () => {
    expect(detectUnexplainedInvalid(build([{ action: type() }, { action: type() }, { action: click(0) }], [false, false, false]))).toEqual([]);
    expect(detectUnexplainedInvalid(build([{ action: type(), ok: false }, { action: type(), ok: false }, { action: click(0) }], [false, true, true]))).toEqual([]);
    expect(detectUnexplainedInvalid(build([{ action: type() }, { action: type() }], [true, true]))).toEqual([]);
    expect(detectUnexplainedInvalid(build([{ action: type() }, { action: type(), url: 'http://x/b' }, { action: type(), url: 'http://x/b' }], [false, true, true]))).toHaveLength(0);
  });

  it('is part of the session signals', () => {
    const s = build([{ action: type() }, { action: type() }, { action: click(0) }], [false, true, true]);
    expect(detectSignals(s).map((x) => x.kind)).toContain('unexplained_invalid');
  });
});

describe('unmarked required fields', () => {
  const field = (state: Record<string, boolean>, name = 'Phone') => ({ mark: 2, tag: 'input', role: 'textbox', name, state, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#phone' });
  const build = (specs: StepSpec[], states: Record<string, boolean>[], name?: string): Trajectory => {
    const s = session(specs);
    return { ...s, steps: s.steps.map((step, i) => ({ ...step, marks: [...step.marks, field(states[i] ?? {}, name)] })) };
  };

  it('flags a field that turns invalid after a click without ever being marked required, once per field and page', () => {
    const s = build([{ action: click() }, { action: click() }, { action: click() }], [{}, { invalid: true }, { invalid: true }]);
    const found = detectUnmarkedRequired(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'unmarked_required', steps: [0], weight: 2, target: { role: 'textbox', name: 'Phone', selector: '#phone' } });
    expect(found[0]?.detail).toBe('textbox "Phone" turned out to be required only after a click, and nothing marked it as required (#phone)');
  });

  it('ignores fields marked required, named as required, already invalid or disabled', () => {
    expect(detectUnmarkedRequired(build([{ action: click() }, { action: click() }], [{ required: true }, { invalid: true }]))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: click() }, { action: click() }], [{}, { invalid: true }], 'Phone *'))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: click() }, { action: click() }], [{ invalid: true }, { invalid: true }]))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: click() }, { action: click() }], [{ disabled: true }, { invalid: true }]))).toEqual([]);
  });

  it('ignores failed clicks, non-clicks, the last step and a page change', () => {
    expect(detectUnmarkedRequired(build([{ action: click(), ok: false }, { action: click() }], [{}, { invalid: true }]))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: scroll('down') }, { action: click() }], [{}, { invalid: true }]))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: click() }], [{ invalid: true }]))).toEqual([]);
    expect(detectUnmarkedRequired(build([{ action: click() }, { action: click(), url: 'http://x/b' }], [{}, { invalid: true }]))).toEqual([]);
  });

  it('recognises names that state the requirement and is part of the session signals', () => {
    expect(['Email (required)', 'Name *', 'Mandatory field'].every(namesRequirement)).toBe(true);
    expect(namesRequirement('Phone')).toBe(false);
    const s = build([{ action: click() }, { action: click() }], [{}, { invalid: true }]);
    expect(detectSignals(s).map((x) => x.kind)).toContain('unmarked_required');
  });
});

describe('lost input', () => {
  const typeInto = (text = 'ann@example.com', mark = 2): Action => ({ action: 'type', mark, text, think_aloud: 'typing' });
  const field = (value: string | undefined, extra: Record<string, boolean> = {}) => ({
    mark: 2, tag: 'input', role: 'textbox', name: 'Email', state: { ...(value === undefined ? {} : { value }), ...extra }, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#email',
  });
  const build = (specs: StepSpec[], values: (string | undefined)[], extra: Record<string, boolean> = {}): Trajectory => {
    const s = session(specs);
    return { ...s, steps: s.steps.map((step, i) => ({ ...step, marks: [...step.marks, field(values[i], extra)] })) };
  };

  it('flags a field that is empty again after it was typed into, listing the typing step and the step that found it empty', () => {
    const s = build([{ action: typeInto() }, { action: click() }, { action: click() }], ['', 'ann@example.com', '']);
    const found = detectLostInput(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'lost_input', steps: [0, 2], weight: 3, target: { role: 'textbox', name: 'Email', selector: '#email' } });
    expect(found[0]?.detail).toBe('textbox "Email" was emptied after it was typed into, so the entry was lost (#email)');
  });

  it('counts a field that is empty on the very next step, and one signal per field and page', () => {
    const s = build([{ action: typeInto() }, { action: typeInto() }, { action: click() }], ['', '', '']);
    const found = detectLostInput(s);
    expect(found).toHaveLength(1);
    expect(found[0]?.steps).toEqual([0, 1, 2]);
  });

  it('ignores a field that kept its text, a cleared field, a retyped field and unrecorded values', () => {
    expect(detectLostInput(build([{ action: typeInto() }, { action: click() }], ['', 'ann@example.com']))).toEqual([]);
    expect(detectLostInput(build([{ action: typeInto('') }, { action: click() }], ['x', '']))).toEqual([]);
    expect(detectLostInput(build([{ action: typeInto() }, { action: typeInto('b@example.com') }, { action: click() }], ['', 'ann@example.com', 'b@example.com']))).toEqual([]);
    expect(detectLostInput(build([{ action: typeInto() }, { action: click() }], [undefined, undefined]))).toEqual([]);
  });

  it('ignores failed entries, locked fields and a change of page', () => {
    expect(detectLostInput(build([{ action: typeInto(), ok: false }, { action: click() }], ['', '']))).toEqual([]);
    expect(detectLostInput(build([{ action: typeInto() }, { action: click() }], ['', ''], { disabled: true }))).toEqual([]);
    expect(detectLostInput(build([{ action: typeInto() }, { action: click(), url: 'http://x/b' }], ['', '']))).toEqual([]);
  });

  it('is part of the session signals', () => {
    const s = build([{ action: typeInto() }, { action: click() }], ['', '']);
    expect(detectSignals(s).map((x) => x.kind)).toContain('lost_input');
  });
});

describe('altered input', () => {
  const typeInto = (text: string, mark = 2): Action => ({ action: 'type', mark, text, think_aloud: 'typing' });
  const field = (value: string | undefined, extra: Record<string, boolean> = {}) => ({
    mark: 2, tag: 'input', role: 'textbox', name: 'Phone', state: { ...(value === undefined ? {} : { value }), ...extra }, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#phone',
  });
  const build = (specs: StepSpec[], values: (string | undefined)[], extra: Record<string, boolean> = {}): Trajectory => {
    const s = session(specs);
    return { ...s, steps: s.steps.map((step, i) => ({ ...step, marks: [...step.marks, field(values[i], extra)] })) };
  };

  it('flags a field that keeps different text than was typed, listing both steps and quoting both values', () => {
    const s = build([{ action: typeInto('0123456789') }, { action: click() }], ['', '01234']);
    const found = detectAlteredInput(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'altered_input', steps: [0, 1], weight: 2, target: { role: 'textbox', name: 'Phone', selector: '#phone' } });
    expect(found[0]?.detail).toBe('textbox "Phone" did not keep what was typed: entered "0123456789", the field shows "01234" (#phone)');
  });

  it('gives one signal per field and page and shortens long values', () => {
    const long = 'a'.repeat(60);
    const s = build([{ action: typeInto(long) }, { action: typeInto('b'.repeat(50)) }, { action: click() }], ['', 'a', 'b']);
    const found = detectAlteredInput(s);
    expect(found).toHaveLength(1);
    expect(found[0]?.steps).toEqual([0, 1, 2]);
    expect(found[0]?.detail).toContain(`entered "${'a'.repeat(39)}…"`);
  });

  it('ignores reformatting, a submitted newline, an emptied field, unrecorded values and a kept value', () => {
    expect(detectAlteredInput(build([{ action: typeInto('5551234567') }, { action: click() }], ['', '(555) 123-4567']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('Ann') }, { action: click() }], ['', 'ANN']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('ann\n') }, { action: click() }], ['', 'ann']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('ann') }, { action: click() }], ['', '']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('ann') }, { action: click() }], [undefined, undefined]))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('') }, { action: click() }], ['', 'x']))).toEqual([]);
  });

  it('ignores failed entries, locked fields, a change of page and a typing step that is last', () => {
    expect(detectAlteredInput(build([{ action: typeInto('abc'), ok: false }, { action: click() }], ['', 'a']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('abc') }, { action: click() }], ['', 'a'], { readonly: true }))).toEqual([]);
    expect(detectAlteredInput(build([{ action: typeInto('abc') }, { action: click(), url: 'http://x/b' }], ['', 'a']))).toEqual([]);
    expect(detectAlteredInput(build([{ action: click() }, { action: typeInto('abc') }], ['', '']))).toEqual([]);
  });

  it('is part of the session signals', () => {
    const s = build([{ action: typeInto('0123456789') }, { action: click() }], ['', '01234']);
    expect(detectSignals(s).map((x) => x.kind)).toContain('altered_input');
  });
});

describe('reverted choices', () => {
  const choose = (option: string, mark = 2): Action => ({ action: 'select', mark, option, think_aloud: 'choosing' });
  const dropdown = (value: string | undefined, extra: Record<string, boolean> = {}) => ({
    mark: 2, tag: 'select', role: 'combobox', name: 'Country', state: { ...(value === undefined ? {} : { value }), ...extra }, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#country',
  });
  const build = (specs: StepSpec[], values: (string | undefined)[], extra: Record<string, boolean> = {}): Trajectory => {
    const s = session(specs);
    return { ...s, steps: s.steps.map((step, i) => ({ ...step, marks: [...step.marks, dropdown(values[i], extra)] })) };
  };

  it('flags a dropdown that shows its old value after a choice, listing both steps and quoting both values', () => {
    const s = build([{ action: choose('Canada') }, { action: click() }], ['United States', 'United States']);
    const found = detectRevertedChoices(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'reverted_choice', steps: [0, 1], weight: 3, target: { role: 'combobox', name: 'Country', selector: '#country' } });
    expect(found[0]?.detail).toBe('combobox "Country" went back to "United States" after "Canada" was chosen (#country)');
  });

  it('gives one signal per dropdown and page', () => {
    const s = build([{ action: choose('Canada') }, { action: choose('France') }, { action: click() }], ['Spain', 'Spain', 'Spain']);
    const found = detectRevertedChoices(s);
    expect(found).toHaveLength(1);
    expect(found[0]?.steps).toEqual([0, 1, 2]);
  });

  it('ignores a choice that stuck, one that changes nothing, and values that are not recorded', () => {
    expect(detectRevertedChoices(build([{ action: choose('Canada') }, { action: click() }], ['Spain', 'Canada']))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: choose('spain') }, { action: click() }], ['Spain', 'Spain']))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: choose('Canada') }, { action: click() }], [undefined, undefined]))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: choose('Canada') }, { action: click() }], ['', '']))).toEqual([]);
  });

  it('ignores failed choices, locked dropdowns, a change of page and a choice that is last', () => {
    expect(detectRevertedChoices(build([{ action: choose('Canada'), ok: false }, { action: click() }], ['Spain', 'Spain']))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: choose('Canada') }, { action: click() }], ['Spain', 'Spain'], { disabled: true }))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: choose('Canada') }, { action: click(), url: 'http://x/b' }], ['Spain', 'Spain']))).toEqual([]);
    expect(detectRevertedChoices(build([{ action: click() }, { action: choose('Canada') }], ['Spain', 'Spain']))).toEqual([]);
  });

  it('is part of the session signals', () => {
    const s = build([{ action: choose('Canada') }, { action: click() }], ['Spain', 'Spain']);
    expect(detectSignals(s).map((x) => x.kind)).toContain('reverted_choice');
  });
});

describe('disabled clicks', () => {
  const disabled = (s: Trajectory, state: { disabled?: boolean } = { disabled: true }): Trajectory => ({
    ...s,
    steps: s.steps.map((step) => ({ ...step, marks: step.marks.map((m) => (m.mark === 0 ? { ...m, state } : m)) })),
  });

  it('flags clicks on a disabled control once per element and page, listing every click', () => {
    const s = disabled(session([{ action: click(0), effect: effect('none') }, { action: click(0), effect: effect('none') }, { action: click(1) }, { action: click(0), url: 'http://x/b' }]));
    const found = detectDisabledClicks(s);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'disabled_click', steps: [0, 1], weight: 2, target: { role: 'button', name: 'Continue', selector: '#go' } });
    expect(found[0]?.detail).toBe('button "Continue" was clicked while disabled (#go)');
    expect(found[1]?.steps).toEqual([3]);
  });

  it('ignores enabled controls, failed clicks and other actions', () => {
    expect(detectDisabledClicks(disabled(session([{ action: click(0) }]), {}))).toEqual([]);
    expect(detectDisabledClicks(disabled(session([{ action: click(0), ok: false }])))).toEqual([]);
    expect(detectDisabledClicks(disabled(session([{ action: scroll('down') }])))).toEqual([]);
  });

  it('is reported instead of a dead click, never as well', () => {
    const s = disabled(session([{ action: click(0), effect: effect('none') }]));
    expect(detectDeadClicks(s)).toEqual([]);
    expect(detectSignals(s).map((x) => x.kind)).toEqual(['disabled_click']);
  });
});

describe('small targets', () => {
  const marks = (box: { w: number; h: number }) => [
    { mark: 0, tag: 'button', role: 'button', name: 'Close', state: {}, box: { x: 0, y: 0, ...box }, selector: '#close' },
    { mark: 1, tag: 'a', role: 'link', name: 'Terms', state: {}, box: { x: 0, y: 0, w: 40, h: 12 }, selector: '#terms' },
    { mark: 2, tag: 'input', role: 'textbox', name: 'Email', state: {}, box: { x: 0, y: 0, w: 200, h: 36 }, selector: '#email' },
  ];
  const touch = (box: { w: number; h: number }, specs: StepSpec[], over: Partial<Trajectory> = {}): Trajectory => {
    const s = session(specs, { touch: true, ...over });
    return { ...s, steps: s.steps.map((step) => ({ ...step, marks: marks(box) })) };
  };

  it('flags a tap on a control under 24px in either dimension, once per element, with every step', () => {
    const s = touch({ w: 40, h: 20 }, [{ action: click(0) }, { action: click(2) }, { action: click(0), at: 9000 }]);
    const found = detectSmallTargets(s);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'small_target', steps: [0, 2], weight: 2, target: { role: 'button', name: 'Close', selector: '#close' } });
    expect(found[0]?.detail).toBe('button "Close" is 40x20px, below the 24px minimum for touch');
  });

  it('accepts controls of exactly 24px and larger', () => {
    expect(detectSmallTargets(touch({ w: 24, h: 24 }, [{ action: click(0) }]))).toEqual([]);
    expect(detectSmallTargets(touch({ w: 44, h: 44 }, [{ action: click(0) }]))).toEqual([]);
  });

  it('exempts links, and ignores marks that were only looked at', () => {
    expect(detectSmallTargets(touch({ w: 44, h: 44 }, [{ action: click(1) }]))).toEqual([]);
    expect(detectSmallTargets(touch({ w: 10, h: 10 }, [{ action: scroll('down') }]))).toEqual([]);
  });

  it('only judges touch sessions', () => {
    const small = { w: 10, h: 10 };
    expect(detectSmallTargets(touch(small, [{ action: click(0) }], { touch: false }))).toEqual([]);
    const unknown = touch(small, [{ action: click(0) }]);
    delete unknown.touch;
    expect(detectSmallTargets(unknown)).toEqual([]);
  });

  it('keeps the same element on two pages apart and honours the size option', () => {
    const s = touch({ w: 30, h: 30 }, [{ action: click(0), url: 'http://x/a', title: 'A' }, { action: click(0), url: 'http://x/b', title: 'B' }]);
    expect(detectSmallTargets(s)).toEqual([]);
    expect(detectSmallTargets(s, { ...DEFAULTS, minTargetSize: 44 }).map((x) => x.steps)).toEqual([[0], [1]]);
    expect(detectSignals(s, { minTargetSize: 44 }).map((x) => x.kind)).toEqual(['small_target', 'small_target']);
  });
});

describe('detectSignals', () => {
  it('combines detectors in step order and counts them', () => {
    const s = session(
      [
        { action: click(), at: 0, effect: effect('none') },
        { action: click(), at: 100, effect: effect('none') },
        { action: click(), at: 200, effect: effect('none') },
        { action: { action: 'give_up', reason: 'stuck', think_aloud: 'no idea' }, at: 5000 },
      ],
      { status: 'gave_up', endReason: 'stuck' },
    );
    const signals = detectSignals(s);
    expect(countSignals(signals)).toEqual({ dead_click: 3, rage_click: 1, give_up: 1 });
    expect(signals[0]?.steps[0]).toBe(0);
    expect(signals.at(-1)?.kind).toBe('give_up');
  });

  it('honours option overrides', () => {
    const s = session([{ action: click(), at: 0 }, { action: click(), at: 100 }]);
    expect(detectSignals(s)).toEqual([]);
    expect(detectSignals(s, { rageClicks: 2 }).map((x) => x.kind)).toEqual(['rage_click']);
  });
});

describe('vague choices', () => {
  const choice = (name: string, role = 'checkbox') => ({
    mark: 0,
    tag: 'input',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#c',
  });
  const run = (name: string, role = 'checkbox', ok = true, action: Action = click(0), url = 'http://x/a') => {
    const s = session([{ action, ok, url }]);
    return detectVagueChoices({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [choice(name, role)] })) });
  };

  it('recognises stock phrases and numbered options only', () => {
    for (const name of ['Checkbox', ' RADIO button ', 'Option 2', 'toggle', 'Item 12', 'Select']) expect(isVagueChoiceName(name)).toBe(true);
    for (const name of ['Subscribe to the newsletter', 'Option 123', 'Optional extras', 'Yes', '']) expect(isVagueChoiceName(name)).toBe(false);
  });

  it('flags a clicked choice with a stock name, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectVagueChoices({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [choice('Option 1', 'radio')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'vague_choice', steps: [0, 1], weight: 1, target: { role: 'radio', name: 'Option 1', selector: '#c' } });
    expect(found[0]?.detail).toBe('radio "Option 1" does not say what it selects (#c)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores meaningful and empty names, other roles, failed steps and typing, and joins the session signals', () => {
    expect(run('Subscribe')).toEqual([]);
    expect(run('')).toEqual([]);
    expect(run('Checkbox', 'button')).toEqual([]);
    expect(run('Checkbox', 'checkbox', false)).toEqual([]);
    expect(run('Checkbox', 'checkbox', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [choice('Switch')] })) });
    expect(all.map((x) => x.kind)).toEqual(['vague_choice']);
  });
});

describe('file-name names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#i',
  });
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectFilenameNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('recognises image file names only', () => {
    for (const name of ['icon-arrow.svg', ' IMG_0231.PNG ', 'logo.webp', 'a.b.jpeg']) expect(isFileNameName(name)).toBe(true);
    for (const name of ['Download report.pdf', 'my photo.png', 'Home', 'png', '.png', 'a/b.png', '']) expect(isFileNameName(name)).toBe(false);
  });

  it('flags a clicked link or button named after an image, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectFilenameNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('btn_go.gif', 'button')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'filename_name', steps: [0, 1], weight: 1, target: { role: 'button', name: 'btn_go.gif', selector: '#i' } });
    expect(found[0]?.detail).toBe('button "btn_go.gif" is named after an image file, not what it does (#i)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores real names, other roles, failed steps and typing, and joins the session signals', () => {
    expect(run('Home')).toEqual([]);
    expect(run('logo.svg', 'checkbox')).toEqual([]);
    expect(run('logo.svg', 'link', false)).toEqual([]);
    expect(run('logo.svg', 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('logo.svg', 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['filename_name']);
  });
});

describe('url names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#u',
  });
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectUrlNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('recognises bare web addresses only', () => {
    for (const name of ['https://example.com/pricing', ' HTTP://a.io ', 'www.example.com', 'ftp://host/f']) expect(isUrlName(name)).toBe(true);
    for (const name of ['Visit https://example.com', 'example.com', 'Pricing', 'www', 'https://', '']) expect(isUrlName(name)).toBe(false);
  });

  it('flags a followed link named with an address, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectUrlNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('https://x.dev/plans', 'link')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'url_name', steps: [0, 1], weight: 1, target: { role: 'link', name: 'https://x.dev/plans', selector: '#u' } });
    expect(found[0]?.detail).toBe('link "https://x.dev/plans" is named with a web address, not where it leads (#u)');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores real names, buttons, failed steps and typing, and joins the session signals', () => {
    expect(run('Pricing')).toEqual([]);
    expect(run('https://x.dev', 'button')).toEqual([]);
    expect(run('https://x.dev', 'link', false)).toEqual([]);
    expect(run('https://x.dev', 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('www.x.dev', 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['url_name']);
  });
});

describe('symbol names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'button',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#x',
  });
  const run = (name: string, role = 'button', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectSymbolNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('recognises names made only of symbols', () => {
    for (const name of ['×', ' >> ', '☰', '🔍', '...', '+']) expect(isSymbolName(name)).toBe(true);
    for (const name of ['', '   ', 'Close', 'x', '2', 'Ä', '× Close', '日本']) expect(isSymbolName(name)).toBe(false);
  });

  it('flags a clicked button or link named with symbols, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectSymbolNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('×', 'button')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'symbol_name', steps: [0, 1], weight: 1, target: { role: 'button', name: '×', selector: '#x' } });
    expect(found[0]?.detail).toBe('button "×" is named with symbols only, not what it does (#x)');
    expect(found[1]?.steps).toEqual([2]);
    expect(run('>>', 'link')).toHaveLength(1);
  });

  it('ignores real and empty names, other roles, failed steps and typing, and joins the session signals', () => {
    expect(run('Close')).toEqual([]);
    expect(run('')).toEqual([]);
    expect(run('×', 'textbox')).toEqual([]);
    expect(run('×', 'button', false)).toEqual([]);
    expect(run('×', 'button', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('☰', 'button')] })) });
    expect(all.map((x) => x.kind)).toEqual(['symbol_name']);
  });
});

describe('long names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#card',
  });
  const long = `Read the full story ${'about our year '.repeat(10)}`.trim();
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectLongNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('measures the name after collapsing whitespace, in characters rather than code units', () => {
    expect(isLongName('a'.repeat(120))).toBe(false);
    expect(isLongName('a'.repeat(121))).toBe(true);
    expect(isLongName(`${'a '.repeat(60)}\n\n  b`)).toBe(true);
    expect(isLongName(`a${'  \n '.repeat(100)}b`)).toBe(false);
    expect(isLongName('🔍'.repeat(120))).toBe(false);
    expect(isLongName('🔍'.repeat(121))).toBe(true);
  });

  it('flags a clicked link or button with a very long name, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectLongNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(long, 'link')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'long_name', steps: [0, 1], weight: 1, target: { role: 'link', selector: '#card' } });
    expect(found[0]?.detail).toContain('has a name over 120 characters long');
    expect(found[1]?.steps).toEqual([2]);
    expect(run(long, 'button')).toHaveLength(1);
  });

  it('ignores short and empty names, other roles, failed steps and typing, and joins the session signals', () => {
    expect(run('Read the full story')).toEqual([]);
    expect(run('')).toEqual([]);
    expect(run(long, 'textbox')).toEqual([]);
    expect(run(long, 'link', false)).toEqual([]);
    expect(run(long, 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(long, 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['long_name']);
  });
});

describe('truncated names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#teaser',
  });
  const cut = 'Our new pricing plans for small te\u2026';
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectTruncatedNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('needs an ellipsis after at least three words', () => {
    expect(isTruncatedName(cut)).toBe(true);
    expect(isTruncatedName('Our new pricing plans for small te...')).toBe(true);
    expect(isTruncatedName('  Our   new plans \u2026  ')).toBe(true);
    expect(isTruncatedName('Read more\u2026')).toBe(false);
    expect(isTruncatedName('Read more...')).toBe(false);
    expect(isTruncatedName('Our new pricing plans')).toBe(false);
    expect(isTruncatedName('Wait... what happened here')).toBe(false);
    expect(isTruncatedName('... ... ...')).toBe(false);
    expect(isTruncatedName('')).toBe(false);
  });

  it('flags a clicked link with a cut-off name, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectTruncatedNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(cut, 'link')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'truncated_name', steps: [0, 1], weight: 1, target: { role: 'link', selector: '#teaser' } });
    expect(found[0]?.detail).toContain('cut off with an ellipsis');
    expect(found[1]?.steps).toEqual([2]);
  });

  it('ignores buttons, whole names, failed steps and typing, and joins the session signals', () => {
    expect(run(cut, 'button')).toEqual([]);
    expect(run('Our new pricing plans')).toEqual([]);
    expect(run(cut, 'link', false)).toEqual([]);
    expect(run(cut, 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(cut, 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['truncated_name']);
  });
});

describe('spelled-out names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#cta',
  });
  const spelled = 'S H O P  N O W';
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectSpelledNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('needs four or more single letters set apart by spaces', () => {
    expect(isSpelledName(spelled)).toBe(true);
    expect(isSpelledName('  B U Y\n N O W ')).toBe(true);
    expect(isSpelledName('\u00c9 \u00d1 \u00dc \u00d6')).toBe(true);
    expect(isSpelledName('B U Y')).toBe(false);
    expect(isSpelledName('SHOP NOW')).toBe(false);
    expect(isSpelledName('S H O P now')).toBe(false);
    expect(isSpelledName('1 2 3 4')).toBe(false);
    expect(isSpelledName('A B C D E F G H I J K L')).toBe(true);
    expect(isSpelledName('')).toBe(false);
  });

  it('flags a clicked link or button, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectSpelledNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(spelled, 'button')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'spelled_name', steps: [0, 1], weight: 1, target: { role: 'button', selector: '#cta' } });
    expect(found[0]?.detail).toContain('spelled out one letter at a time');
    expect(found[1]?.steps).toEqual([2]);
    expect(run(spelled)).toHaveLength(1);
  });

  it('ignores other roles, whole names, failed steps and typing, and joins the session signals', () => {
    expect(run(spelled, 'textbox')).toEqual([]);
    expect(run('Shop now')).toEqual([]);
    expect(run(spelled, 'link', false)).toEqual([]);
    expect(run(spelled, 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(spelled, 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['spelled_name']);
  });
});

describe('repeated names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#cta',
  });
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectRepeatedNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('needs the same words said two or more times over', () => {
    expect(isRepeatedName('Shop Shop')).toBe(true);
    expect(isRepeatedName('Read more  read MORE')).toBe(true);
    expect(isRepeatedName('Buy buy buy')).toBe(true);
    expect(isRepeatedName('Shop')).toBe(false);
    expect(isRepeatedName('Shop now')).toBe(false);
    expect(isRepeatedName('Read more read less')).toBe(false);
    expect(isRepeatedName('Back to back')).toBe(false);
    expect(isRepeatedName('>> >>')).toBe(false);
    expect(isRepeatedName('')).toBe(false);
  });

  it('flags a clicked link or button, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectRepeatedNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('Shop Shop', 'button')] })) });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'repeated_name', steps: [0, 1], weight: 1, target: { role: 'button', selector: '#cta' } });
    expect(found[0]?.detail).toContain('repeats the same words');
    expect(found[1]?.steps).toEqual([2]);
    expect(run('Shop Shop')).toHaveLength(1);
  });

  it('ignores other roles, single names, failed steps and typing, and joins the session signals', () => {
    expect(run('Shop Shop', 'textbox')).toEqual([]);
    expect(run('Shop now')).toEqual([]);
    expect(run('Shop Shop', 'link', false)).toEqual([]);
    expect(run('Shop Shop', 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('Shop Shop', 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['repeated_name']);
  });
});

describe('shouting names', () => {
  const control = (name: string, role: string) => ({
    mark: 0,
    tag: 'a',
    role,
    name,
    state: {},
    box: { x: 0, y: 0, w: 1, h: 1 },
    selector: '#cta',
  });
  const run = (name: string, role = 'link', ok = true, action: Action = click(0)) => {
    const s = session([{ action, ok }]);
    return detectShoutingNames({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control(name, role)] })) });
  };

  it('needs a whole sentence with no lowercase letter', () => {
    expect(isShoutingName('SUBSCRIBE TO OUR NEWSLETTER TODAY')).toBe(true);
    expect(isShoutingName('  GET   YOUR FREE QUOTE NOW! ')).toBe(true);
    expect(isShoutingName('ÜBER UNSERE ANGEBOTE ERFAHREN')).toBe(true);
    expect(isShoutingName('SIGN IN')).toBe(false);
    expect(isShoutingName('GO TO US')).toBe(false);
    expect(isShoutingName('Subscribe to our newsletter today')).toBe(false);
    expect(isShoutingName('SUBSCRIBE TO our NEWSLETTER')).toBe(false);
    expect(isShoutingName('日本語 の 名前 です 本当に')).toBe(false);
    expect(isShoutingName('1 2 3 4 5 6 7 8 9 10 11 12')).toBe(false);
    expect(isShoutingName('')).toBe(false);
  });

  it('flags a clicked link or button, once per element and page', () => {
    const s = session([{ action: click(0) }, { action: click(0) }, { action: click(0), url: 'http://x/b' }]);
    const found = detectShoutingNames({
      ...s,
      steps: s.steps.map((step) => ({ ...step, marks: [control('BUY YOUR TICKETS ONLINE NOW', 'button')] })),
    });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ kind: 'shouting_name', steps: [0, 1], weight: 1, target: { role: 'button', selector: '#cta' } });
    expect(found[0]?.detail).toContain('entirely in capitals');
    expect(found[1]?.steps).toEqual([2]);
    expect(run('BUY YOUR TICKETS ONLINE NOW')).toHaveLength(1);
  });

  it('ignores other roles, normal names, failed steps and typing, and joins the session signals', () => {
    expect(run('BUY YOUR TICKETS ONLINE NOW', 'textbox')).toEqual([]);
    expect(run('Buy your tickets online now')).toEqual([]);
    expect(run('BUY YOUR TICKETS ONLINE NOW', 'link', false)).toEqual([]);
    expect(run('BUY YOUR TICKETS ONLINE NOW', 'link', true, { action: 'type', mark: 0, text: 'x', think_aloud: 't' })).toEqual([]);
    const s = session([{ action: click(0) }]);
    const all = detectSignals({ ...s, steps: s.steps.map((step) => ({ ...step, marks: [control('BUY YOUR TICKETS ONLINE NOW', 'link')] })) });
    expect(all.map((x) => x.kind)).toEqual(['shouting_name']);
  });
});
