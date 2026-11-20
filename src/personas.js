// Built-in personas. Each one shapes how the simulated user reads, hesitates and gives up.
export const PERSONAS = {
  novice: {
    id: 'novice',
    name: 'Nervous first-timer',
    description:
      'Rarely uses the web beyond email and shopping. Reads labels literally, avoids anything that sounds irreversible, and is unsure what icons mean.',
    patience: 6,
    traits: [
      'takes labels at face value and ignores jargon',
      'hesitates before buttons that sound destructive or financial',
      'does not know common icon conventions (hamburger, kebab, gear)',
      'gives up after a handful of fruitless attempts',
    ],
  },
  skimmer: {
    id: 'skimmer',
    name: 'Impatient skimmer',
    description:
      'Tech-comfortable but in a hurry. Scans for big buttons and headings, skips body text, and clicks the first thing that looks plausible.',
    patience: 8,
    traits: [
      'does not read paragraphs, only headings and button text',
      'clicks the most visually prominent element first',
      'abandons a flow if a form asks for more than is obviously needed',
      'notices slow or unresponsive pages immediately',
    ],
  },
  'low-vision': {
    id: 'low-vision',
    name: 'Low-vision keyboard user',
    description:
      'Uses large text and relies on clear contrast, visible focus and descriptive link text. Small or low-contrast targets are easy to miss.',
    patience: 10,
    traits: [
      'struggles with small, low-contrast or icon-only controls',
      'depends on descriptive link and button text',
      'is confused by content that moves or appears without warning',
      'prefers fewer, larger, clearly labelled targets',
    ],
  },
};

export function listPersonas() {
  return Object.values(PERSONAS);
}

export function getPersona(id) {
  const p = PERSONAS[id];
  if (!p) {
    throw new Error(`Unknown persona "${id}". Available: ${Object.keys(PERSONAS).join(', ')}`);
  }
  return p;
}
