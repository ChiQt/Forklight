import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSession, addRoot, forkBranch, selectBranch, candidateCost,
  remainingBudget, exportSession, importSession} from '../web/engine.js';
import {scenarios, completeDemo, canCompleteDemo} from '../web/demo.js';

function start(scenario = scenarios[0], options = {}) {
  const session = createSession({prompt: scenario.prompt, ...options});
  return addRoot(session, completeDemo(scenario.prompt, scenario.id));
}

function fork(session, index, rank = 1, scenario = scenarios[0]) {
  const parent = session.branches.find(branch => branch.id === session.activeId);
  const alternative = parent.tokens[index].alternatives[rank];
  const prefix = session.prompt + parent.tokens.slice(0, index).map(token => token.text).join('') + alternative.text;
  return forkBranch(session, parent.id, index, alternative, completeDemo(prefix, scenario.id));
}

test('detour price uses base-2 odds against the best visible candidate', () => {
  const token = {logprob: Math.log(0.1), alternatives: [{text: 'a', logprob: Math.log(0.8)}]};
  assert.ok(Math.abs(candidateCost(token, {logprob: Math.log(0.1)}) - 3) < 1e-12);
  assert.equal(candidateCost(token, {logprob: Math.log(0.8)}), 0);
  assert.equal(candidateCost(token, {logprob: null}), null);
  assert.equal(candidateCost({logprob: null, alternatives: []}, {logprob: null}), null);
});

test('fork preserves prefix and source distribution without mutating the parent', () => {
  const session = start();
  const before = JSON.stringify(session);
  const next = fork(session, 4);
  assert.equal(JSON.stringify(session), before);
  assert.equal(next.branches.length, 2);
  const [root, child] = next.branches;
  assert.deepEqual(child.tokens.slice(0, 4), root.tokens.slice(0, 4));
  assert.deepEqual(child.tokens[4].alternatives, root.tokens[4].alternatives);
  assert.equal(child.tokens[4].forced, true);
  assert.equal(child.text, child.tokens.map(token => token.text).join(''));
  assert.equal(child.parentId, 'b0');
  assert.equal(child.forcedText, 'a song');
  assert.equal(next.activeId, 'b1');
  assert.equal(remainingBudget(next), 8 - child.cost);
  child.tokens[0].alternatives[0].text = 'changed';
  assert.equal(JSON.stringify(session), before);
});

test('forking earlier removes discarded interventions; later forks accumulate', () => {
  const first = fork(start(), 6, 2);
  const second = fork(first, 0, 1);
  const branch = second.branches.at(-1);
  assert.equal(branch.interventions.length, 1);
  assert.equal(branch.totalCost, branch.cost);
  const third = fork(second, 4, 2).branches.at(-1);
  assert.deepEqual(third.interventions.map(edit => edit.index), [0, 4]);
  assert.equal(third.totalCost, branch.cost + third.cost);
});

test('reforking an intervention replaces its previous price', () => {
  const first = fork(start(), 0, 1);
  const second = fork(first, 0, 2);
  const branch = second.branches.at(-1);
  assert.equal(branch.interventions.length, 1);
  assert.equal(branch.totalCost, branch.cost);
});

test('refork keeps the original best probability even if it was omitted from top-k', () => {
  const completion = {text: 'a', tokens: [{text: 'a', logprob: Math.log(0.8), alternatives: [
    {text: 'b', logprob: Math.log(0.1)}, {text: 'c', logprob: Math.log(0.05)},
  ]}], source: 'live', model: 'test', seed: 42, finish_reason: 'stop'};
  const empty = {...completion, text: '', tokens: []};
  let session = addRoot(createSession({prompt: 'x', source: 'live'}), completion);
  session = forkBranch(session, 'b0', 0, completion.tokens[0].alternatives[0], empty);
  session = forkBranch(session, 'b1', 0, completion.tokens[0].alternatives[1], empty);
  assert.ok(Math.abs(session.branches[2].cost - 4) < 1e-12);
  assert.deepEqual(importSession(exportSession(session)), session);
});

test('a branch may not spend beyond its budget', () => {
  assert.throws(() => fork(start(scenarios[0], {budget: 0}), 0), /budget/);
  let session = fork(start(), 0, 2);
  session = fork(session, 2, 2);
  assert.throws(() => fork(session, 4, 2), /budget/);
});

test('only genuine measured alternatives can be forced', () => {
  const session = start();
  const completion = completeDemo(scenarios[0].prompt, scenarios[0].id);
  assert.throws(() => forkBranch(session, 'b0', 0, {text: 'forged', logprob: 0}, completion), /returned/);
  assert.throws(() => forkBranch(session, 'b0', 0, session.branches[0].tokens[0], completion), /different/);
  const token = session.branches[0].tokens[0];
  assert.throws(() => forkBranch(session, 'b0', 0, {...token.alternatives[1], logprob: 0}, completion), /returned/);
  token.alternatives[1].logprob = null;
  assert.throws(() => fork(session, 0), /probability/);
});

test('every vignette and choice has a deterministic authored continuation', () => {
  for (const scenario of scenarios) {
    const session = start(scenario);
    assert.deepEqual(start(scenario), session);
    for (const index of [0, 2, 4, 6]) {
      for (const rank of [1, 2]) {
        const child = fork(session, index, rank, scenario).branches.at(-1);
        assert.equal(child.tokens.length, 8);
        assert.ok(child.text.endsWith('.'));
      }
    }
    assert.equal(canCompleteDemo(scenario.prompt, scenario.id), true);
    assert.equal(canCompleteDemo(scenario.prompt + 'unwritten future', scenario.id), false);
  }
});

test('demo refuses custom prompts instead of pretending to run a model', () => {
  assert.throws(() => completeDemo('Write anything', 'observatory'), /fixed story/);
  assert.throws(() => completeDemo(scenarios[0].prompt + 'a warn', 'observatory'), /authored/);
  assert.equal(canCompleteDemo('', 'missing'), false);
});

test('JSON round trip restores a nested branch and selected comparison', () => {
  const session = selectBranch(fork(fork(start(), 0), 4), 'b0');
  assert.deepEqual(importSession(exportSession(session)), session);
  assert.equal(importSession(exportSession(createSession({prompt: 'Hello'}))).activeId, null);
});

test('import rejects forged ancestry, costs, content, and intervention history', () => {
  const valid = exportSession(fork(start(), 0));
  for (const mutate of [
    data => { data.version = 42; },
    data => { data.activeId = 'not-a-branch'; },
    data => { data.branches[1].parentId = 'b1'; },
    data => { data.branches[1].totalCost = 0; },
    data => { data.branches[1].tokens[0].text = 'forged'; },
    data => { data.branches[1].text += 'forged'; },
    data => { data.branches[1].interventions = []; },
    data => { data.branches[0].tokens[0].logprob = 1; },
    data => { data.branches[0].tokens[0].alternatives.push({...data.branches[0].tokens[0].alternatives[0]}); },
    data => { data.source = 'unknown'; },
  ]) {
    const data = JSON.parse(valid);
    mutate(data);
    assert.throws(() => importSession(JSON.stringify(data)));
  }
  assert.throws(() => importSession('not json'), /JSON/);
  assert.throws(() => importSession('x'.repeat(2 * 1024 * 1024 + 1)), /2 MB/);
  assert.throws(() => importSession('null'), /version/);
});

test('tokenization mismatches are rejected instead of inventing token offsets', () => {
  const session = createSession({prompt: 'Hello'});
  const completion = completeDemo(scenarios[0].prompt);
  assert.throws(() => addRoot(session, {...completion, text: 'different'}), /reconstruct/);
});

test('invalid configuration and unknown branches fail explicitly', () => {
  assert.throws(() => createSession({prompt: ' '}), /prompt/);
  assert.throws(() => createSession({prompt: 'x', budget: NaN}), /budget/);
  assert.throws(() => createSession({prompt: 'x', seed: -1}), /seed/);
  assert.throws(() => createSession({prompt: 'x', temperature: 3}), /Temperature/);
  assert.throws(() => selectBranch(start(), 'missing'), /exist/);
  assert.throws(() => remainingBudget(start(), 'missing'), /exist/);
});

test('the bundled Qwen experiment faithfully reproduces its measured traces', () => {
  const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const verification = read('../docs/experiments/verification.json');
  const rootTrace = read('../docs/experiments/root-trace.json');
  const forkTrace = read('../docs/experiments/fork-trace.json');
  const session = importSession(readFileSync(new URL('../web/examples/qwen-session.json', import.meta.url), 'utf8'));
  const [root, fork] = session.branches;
  const index = verification.fork_index;
  const prefix = rootTrace.tokens.slice(0, index).map(token => token.text).join('');
  assert.equal(session.source, 'live');
  assert.equal(session.prompt, verification.parameters.prompt);
  assert.equal(session.temperature, verification.parameters.temperature);
  assert.equal(session.seed, verification.parameters.seed);
  assert.equal(session.budget, 8);
  assert.equal(root.text, rootTrace.text);
  assert.deepEqual(root.tokens, rootTrace.tokens);
  assert.equal(root.model, verification.runtime.model);
  assert.equal(root.tokens[index].text, verification.original_token);
  assert.deepEqual(fork.tokens.slice(0, index), rootTrace.tokens.slice(0, index));
  assert.equal(fork.tokens[index].text, verification.forced_candidate.text);
  assert.equal(fork.tokens[index].forced, true);
  assert.deepEqual(fork.tokens.slice(index + 1), forkTrace.tokens);
  assert.equal(fork.text, prefix + verification.forced_candidate.text + forkTrace.text);
  assert.ok(Math.abs(fork.cost - verification.detour_bits) < 1e-9);
  assert.equal(fork.totalCost, fork.cost);
  assert.deepEqual(importSession(exportSession(session)), session);
});
