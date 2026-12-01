// These are authored branching vignettes, NOT model outputs. The probabilities are
// illustrative, and the decision spans are NOT the output of a real tokenizer.
// Live mode obtains both tokens and log probabilities from a completion server.

const fixtures = [
  {
    id: 'observatory', title: 'The last observatory',
    prompt: 'At 03:17, the silent observatory received ',
    mission: 'Make first contact feel like coming home.',
    pieces: [
      ['a warning', 'an invitation', 'a lullaby'], '. The signal came from ',
      ['the abandoned moon', 'a city in the clouds', 'our own garden'], '. We answered with ',
      ['silence', 'a song', 'our names'], '. By dawn, the sky had learned to ',
      ['wait', 'listen', 'dream'], '.',
    ],
  },
  {
    id: 'garden', title: 'The glass garden',
    prompt: 'The botanist planted a memory and grew ',
    mission: 'Turn a lonely experiment into a celebration.',
    pieces: [
      ['a glass forest', 'a tiny sun', 'a sleeping ocean'], '. Its roots remembered ',
      ['every goodbye', 'a forgotten summer', 'the first rain'], '. She watered it with ',
      ['tears', 'laughter', 'starlight'], '. That night, the whole city ',
      ['stood still', 'bloomed', 'dreamed in blue'], '.',
    ],
  },
  {
    id: 'letter', title: 'A letter from tomorrow',
    prompt: 'The letter from my future self contained ',
    mission: 'Give the future a little more courage.',
    pieces: [
      ['an apology', 'a ticket', 'a blank page'], '. It smelled of ',
      ['rain', 'the sea', 'fresh ink'], '. Beneath the date, someone had written ',
      ['"stay"', '"begin"', '"imagine"'], '. So I opened ',
      ['the old photograph', 'the front door', 'a new notebook'], '.',
    ],
  },
];

export const scenarios = fixtures.map(({id, title, prompt, mission}) => ({id, title, prompt, mission}));

function parsePrefix(prompt, scenarioId) {
  const fixture = fixtures.find(item => item.id === scenarioId);
  if (!fixture || typeof prompt !== 'string' || !prompt.startsWith(fixture.prompt)) {
    throw new Error('The demo uses fixed story prompts. Start a new scene or switch to live mode.');
  }
  let rest = prompt.slice(fixture.prompt.length);
  let position = 0;
  let state = 0;
  while (rest.length && position < fixture.pieces.length) {
    const piece = fixture.pieces[position];
    const options = Array.isArray(piece) ? piece : [piece];
    const selected = options.findIndex(option => rest.startsWith(option));
    if (selected < 0) throw new Error('No authored continuation exists for this demo prefix.');
    rest = rest.slice(options[selected].length);
    if (Array.isArray(piece)) state = selected;
    position++;
  }
  if (rest.length) throw new Error('No authored continuation exists for this demo prefix.');
  return {fixture, position, state};
}

export function canCompleteDemo(prompt, scenarioId) {
  try { parsePrefix(prompt, scenarioId); return true; } catch { return false; }
}

export function completeDemo(prompt, scenarioId = 'observatory') {
  const {fixture, position, state} = parsePrefix(prompt, scenarioId);
  const tokens = fixture.pieces.slice(position).map(piece => {
    if (!Array.isArray(piece)) return {text: piece, logprob: 0, alternatives: []};
    // A choice sets the vignette's lane. Later defaults follow that lane.
    const alternatives = [0.72, 0.22, 0.06].map((p, rank) => ({
      text: piece[(state + rank) % 3], logprob: Math.log(p), replayable: true,
    }));
    return {text: piece[state], logprob: alternatives[0].logprob, alternatives};
  });
  return {text: tokens.map(token => token.text).join(''), tokens,
    model: 'Authored fixture · not a model', seed: 42, finish_reason: 'stop', source: 'demo'};
}
