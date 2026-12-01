// A branch is a prefix, one intervention, and a fresh continuation. No hidden state.
// Log probabilities use nats; dividing by ln(2) converts a detour's price to bits.

const MAX_BRANCHES = 64;
const MAX_TOKENS = 2048;
const MAX_TEXT = 65536;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function finite(value, lo, hi) {
  return typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi;
}

function string(value, max = MAX_TEXT) {
  return typeof value === 'string' && value.length <= max;
}

function probability(value) {
  return value === null || finite(value, -1e6, 0);
}

function copyToken(token) {
  check(token && string(token.text, 8192) && token.text.length > 0, 'Invalid token text.');
  check(probability(token.logprob), 'Invalid token log probability.');
  check(Array.isArray(token.alternatives) && token.alternatives.length <= 32, 'Invalid candidates.');
  const seen = new Set();
  const alternatives = token.alternatives.map(candidate => {
    check(candidate && string(candidate.text, 8192) && candidate.text.length > 0, 'Invalid candidate text.');
    check(probability(candidate.logprob), 'Invalid candidate log probability.');
    check(!seen.has(candidate.text), 'Duplicate candidate text.');
    seen.add(candidate.text);
    return {text: candidate.text, logprob: candidate.logprob,
      ...(typeof candidate.replayable === 'boolean' ? {replayable: candidate.replayable} : {})};
  });
  return {text: token.text, logprob: token.logprob, alternatives,
    ...(token.forced === true ? {forced: true} : {}),
    ...(finite(token.referenceLogprob, -1e6, 0) ? {referenceLogprob: token.referenceLogprob} : {})};
}

function normalizeCompletion(completion, session) {
  check(completion && completion.source === session.source, 'Completion source does not match the session.');
  check(Array.isArray(completion.tokens) && completion.tokens.length <= MAX_TOKENS, 'Too many tokens.');
  const tokens = completion.tokens.map(copyToken);
  check(!tokens.some(token => token.forced), 'A fresh completion cannot contain interventions.');
  check(string(completion.text) && tokens.map(token => token.text).join('') === completion.text,
    'Token text does not reconstruct the completion; branching would be ambiguous.');
  check(string(completion.model, 256) && completion.model.length > 0, 'Invalid model name.');
  check(Number.isSafeInteger(completion.seed), 'Invalid completion seed.');
  check(completion.finish_reason === null || string(completion.finish_reason, 64), 'Invalid finish reason.');
  return {text: completion.text, tokens, model: completion.model, seed: completion.seed,
    finish_reason: completion.finish_reason, source: completion.source};
}

export function createSession({prompt, budget = 8, temperature = 0.8, seed = 42, source = 'demo'}) {
  check(string(prompt, 16000) && prompt.trim().length > 0, 'Enter a prompt of 1–16000 characters.');
  check(finite(budget, 0, 64), 'The budget must be between 0 and 64 bits.');
  check(finite(temperature, 0, 2), 'Temperature must be between 0 and 2.');
  check(Number.isSafeInteger(seed) && seed >= 0 && seed <= 2147483647, 'Invalid seed.');
  check(source === 'demo' || source === 'live', 'Unknown session source.');
  return {version: 1, prompt, budget, temperature, seed, source, branches: [], activeId: null};
}

export function addRoot(session, completion) {
  check(session.branches.length === 0, 'This session already has a root.');
  const root = {...normalizeCompletion(completion, session), id: 'b0', parentId: null,
    forkIndex: null, forcedText: null, cost: 0, totalCost: 0, interventions: []};
  return {...session, branches: [root], activeId: root.id};
}

export function candidateCost(token, alternative) {
  if (!token || !alternative || !finite(alternative.logprob, -1e6, 0)) return null;
  const observed = [token.referenceLogprob, token.logprob, ...(token.alternatives || []).map(candidate => candidate.logprob)]
    .filter(value => finite(value, -1e6, 0));
  if (!observed.length) return null;
  return Math.max(0, (Math.max(...observed) - alternative.logprob) / Math.LN2);
}

export function forkBranch(session, parentId, tokenIndex, alternative, completion) {
  check(session.branches.length < MAX_BRANCHES, `A session can hold at most ${MAX_BRANCHES} branches.`);
  const parent = session.branches.find(branch => branch.id === parentId);
  check(parent, 'The parent branch does not exist.');
  check(Number.isInteger(tokenIndex) && tokenIndex >= 0 && tokenIndex < parent.tokens.length, 'Invalid fork position.');
  const token = parent.tokens[tokenIndex];
  const candidate = token.alternatives.find(item => item.text === alternative?.text);
  check(candidate && candidate.logprob === alternative.logprob, 'Choose a returned candidate.');
  check(candidate.text !== token.text, 'Choose a different candidate to make a fork.');
  const cost = candidateCost(token, candidate);
  check(cost !== null, 'This candidate has no measured probability.');

  // An edit after the fork no longer belongs to this path, so it must not cost bits.
  const interventions = parent.interventions.filter(edit => edit.index < tokenIndex)
    .map(edit => ({...edit}));
  interventions.push({index: tokenIndex, text: candidate.text, cost});
  const totalCost = interventions.reduce((sum, edit) => sum + edit.cost, 0);
  check(totalCost <= session.budget + 1e-9, 'This detour exceeds the branch budget.');
  const tail = normalizeCompletion(completion, session);
  // Preserve the reference even if a provider omitted the sampled token from top-k.
  const referenceLogprob = Math.max(...[token.referenceLogprob, token.logprob,
    ...token.alternatives.map(item => item.logprob)].filter(value => finite(value, -1e6, 0)));
  const forced = {...copyToken(token), text: candidate.text, logprob: candidate.logprob,
    forced: true, referenceLogprob};
  const tokens = [...parent.tokens.slice(0, tokenIndex).map(copyToken), forced, ...tail.tokens];
  const text = tokens.map(item => item.text).join('');
  check(tokens.length <= MAX_TOKENS && text.length <= MAX_TEXT, 'This branch is too long.');
  const branch = {...tail, text, tokens, id: `b${session.branches.length}`, parentId,
    forkIndex: tokenIndex, forcedText: candidate.text, cost, totalCost, interventions};
  return {...session, branches: [...session.branches, branch], activeId: branch.id};
}

export function selectBranch(session, id) {
  check(session.branches.some(branch => branch.id === id), 'This branch does not exist.');
  return {...session, activeId: id};
}

export function remainingBudget(session, branchId = session.activeId) {
  const branch = session.branches.find(item => item.id === branchId);
  check(branch || branchId === null, 'This branch does not exist.');
  return Math.max(0, session.budget - (branch?.totalCost || 0));
}

export function exportSession(session) {
  return JSON.stringify(importSession(JSON.stringify(session)), null, 2);
}

export function importSession(json) {
  check(string(json, 2 * 1024 * 1024), 'Session files must be smaller than 2 MB.');
  let data;
  try { data = JSON.parse(json); } catch { throw new Error('This is not a valid JSON session.'); }
  check(data && data.version === 1, 'Unsupported session version.');
  check(Array.isArray(data.branches) && data.branches.length <= MAX_BRANCHES, 'Invalid branch list.');
  let session = createSession(data);

  // Rebuild instead of trusting stored costs, parent links, or inherited text.
  for (const branch of data.branches) {
    check(branch && branch.id === `b${session.branches.length}`, 'Invalid branch order.');
    if (session.branches.length === 0) {
      check(branch.parentId === null, 'The first branch must be a root.');
      session = addRoot(session, branch);
    } else {
      check(Number.isInteger(branch.forkIndex), 'Invalid fork position.');
      const parent = session.branches.find(item => item.id === branch.parentId);
      const candidate = parent?.tokens[branch.forkIndex]?.alternatives.find(item => item.text === branch.forcedText);
      check(candidate && Array.isArray(branch.tokens), 'Invalid branch ancestry.');
      const tokens = branch.tokens.slice(branch.forkIndex + 1);
      session = forkBranch(session, branch.parentId, branch.forkIndex, candidate,
        {...branch, tokens, text: tokens.map(token => token.text).join('')});
    }
    const rebuilt = session.branches.at(-1);
    check(branch.text === rebuilt.text && JSON.stringify(branch.tokens.map(copyToken)) === JSON.stringify(rebuilt.tokens),
      'The branch text or tokens were altered.');
    check(branch.forkIndex === rebuilt.forkIndex && branch.forcedText === rebuilt.forcedText &&
      JSON.stringify(branch.interventions) === JSON.stringify(rebuilt.interventions), 'Invalid intervention history.');
    check(finite(branch.cost, 0, 1e7) && Math.abs(branch.cost - rebuilt.cost) < 1e-9 &&
      finite(branch.totalCost, 0, 64) && Math.abs(branch.totalCost - rebuilt.totalCost) < 1e-9,
      'The stored branch cost is inconsistent.');
  }
  if (session.branches.length) return selectBranch(session, data.activeId);
  check(data.activeId === null, 'An empty session cannot select a branch.');
  return session;
}
