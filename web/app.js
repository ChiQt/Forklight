import {createSession, addRoot, forkBranch, selectBranch, remainingBudget,
  candidateCost, exportSession, importSession} from './engine.js';
import {scenarios, completeDemo, canCompleteDemo} from './demo.js';

// The UI owns selection and pending requests. The engine owns the experiment.
const $ = id => document.getElementById(id);
const words = {
  en: {
    how: 'How to play', eyebrow: 'A SMALL LAB FOR LANGUAGE MODEL WHAT-IFS',
    title: 'Every word is a <em>fork.</em>', intro: 'Take the less likely word. See where the story goes.',
    demo: 'Playground', live: 'Your model', scene: 'SCENE', settings: 'Experiment settings', restart: 'New run',
    liveTitle: 'Bring your own language model.', promptLabel: 'Completion prompt', generate: 'Generate a starting path',
    missionLabel: 'YOUR MISSION', missionNote: 'You decide when the story gets there.', paths: 'Your paths',
    budget: 'Detour budget', budgetHint: 'Less likely choices cost more. Spend a little. Change a lot.',
    export: 'Export experiment', import: 'Import experiment', story: 'Story', compare: 'Compare paths',
    starting: 'THE STARTING LINE', tokenHint: 'Click a word to inspect its alternatives. Underlined spans have demo forks.',
    nextWord: 'What if it said…', explanation: 'A detour measures the local probability gap, not creativity or truth. Each new path keeps the original intact.',
    learn: 'Behind the experiment', footer: 'Small code. Many possible worlds.', local: 'No account. No tracking. Runs locally.',
    helpTitle: 'One small choice.<br>A different story.', gotIt: "Let's explore",
    helpBody: '<p><strong>1. Read the starting path.</strong> Pick an underlined span. The panel shows the alternatives and their illustrative probabilities.</p><p><strong>2. Take a detour.</strong> Choose another candidate. A new path keeps everything before that choice and continues from your edit. The original is always there.</p><p><strong>3. Spend your bits.</strong> A choice half as likely as the best visible candidate costs 1 bit; a quarter as likely costs 2. Only your interventions cost bits. Forking earlier removes later edits from the new budget.</p><p><strong>A small, honest experiment.</strong> The demo is a handcrafted branching story: its spans and probabilities are illustrative, not model tokens or measurements. Live mode uses a text-completion model and its returned logprobs. Branches submit text prefixes for re-tokenization, not forced token IDs. The budget does not measure meaning or creativity, and the mission is yours to judge.</p><p>Live setup: run <code>python server.py</code> with <code>FORKLIGHT_MODEL</code> and <code>FORKLIGHT_BASE_URL</code> configured. See the bilingual README for details. A static GitHub Pages demo cannot connect through this local bridge.</p>',
    settingsNote: 'Applied to your next new run. The demo uses fixed, handcrafted continuations.', saveSettings: 'Save settings',
    demoBadge: 'AUTHORED DEMO', liveBadge: 'MODEL TRACE', original: 'Original path', path: 'Path', selected: 'SELECTED SPAN',
    candidate: 'CANDIDATE', probability: 'P(token)', current: 'current choice', fork: 'create a fork',
    noTrace: 'No alternatives were returned for this span. Try an underlined word.',
    demoNote: 'Handcrafted story spans and probabilities. These are not real model outputs.',
    liveNote: 'Returned probabilities may cover only part of the vocabulary. Their sum need not be 100%.',
    overBudget: 'over budget', notReplayable: 'no demo continuation', noProbability: 'probability unavailable',
    choose: 'Choose a span in the story to see its alternatives.', compareEmpty: 'Make your first fork, then compare it with the original.',
    baseline: 'ORIGINAL PATH', edited: 'CURRENT PATH', demoModel: 'Handcrafted fixture · not a model',
    offline: 'Live mode needs the local Python bridge and a configured text-completion model. Set FORKLIGHT_MODEL, then restart python server.py. The offline demo is ready to explore.',
    connected: 'Local bridge configured. Model: ', liveMission: 'Change the direction of the continuation with as few detour bits as possible.',
    working: 'Generating a continuation…', created: 'A new path is ready. Your original is preserved.',
    exported: 'Experiment exported. It includes your prompt and generated text.', imported: 'Experiment restored.',
    settingsSaved: 'Settings saved. Choose New run to apply them.', loaded: 'A fresh scene. Choose an underlined span to take a detour.',
    unavailable: 'Start the local bridge with a model configured to use live mode.',
    emptyCompletion: 'The model returned no text. Try another prompt or check its stop settings.',
    branchLimit: 'This experiment has 64 paths. Export it and start a new run.',
    example: 'Real Qwen example', recorded: 'Recorded Qwen experiment loaded. Inspect and compare offline; new continuations require a configured model.',
    recordedScene: 'Recorded model trace', tokenHintLive: 'Click a token to inspect returned alternatives. New forks need a configured model.',
  },
  zh: {
    how: '玩法说明', eyebrow: '一个探索语言模型「如果」的小实验室',
    title: '每个词，都是<em>岔路。</em>', intro: '选择一个不那么可能的词，看看故事会走向哪里。',
    demo: '故事实验室', live: '连接模型', scene: '场景', settings: '实验设置', restart: '重新开始',
    liveTitle: '带上你自己的语言模型。', promptLabel: '续写提示词', generate: '生成初始路线',
    missionLabel: '你的任务', missionNote: '故事是否抵达目标，由你判断。', paths: '探索路线',
    budget: '绕路预算', budgetHint: '越不可能，代价越高。花一点预算，改变故事的方向。',
    export: '导出实验', import: '导入实验', story: '故事', compare: '路线对比', starting: '故事的起点',
    tokenHint: '点击文本查看候选。带下划线的片段可以在演示中分岔。', nextWord: '如果换成……',
    explanation: '绕路代价只衡量局部概率差，不代表创造力或真实性。每次分岔都会保留原路线。',
    learn: '理解这个实验', footer: '小小代码，许多可能的世界。', local: '无需账号 · 无追踪 · 本地运行',
    helpTitle: '一个小小的选择，<br>另一种故事。', gotIt: '开始探索',
    helpBody: '<p><strong>1. 读一读初始路线。</strong>点击带下划线的片段，查看其他候选及其示意概率。</p><p><strong>2. 走一条岔路。</strong>选择另一个候选，新路线保留此前的文本，从替换处继续。原来的路线始终保留。</p><p><strong>3. 花费你的 bits。</strong>如果一个候选的概率是已知最佳候选的一半，需要 1 bit；四分之一，需要 2 bits。只有主动替换消耗预算。回到更早的位置分岔，后面的修改不再计费。</p><p><strong>一个小而诚实的实验。</strong>演示故事由人工编写，片段和概率都只作示意，并非真实模型的 token 或测量值。真实模式使用文本续写模型返回的 logprobs。分岔会重新提交文本前缀进行分词，不是强制指定 token ID。预算不是语义或创造力评分，任务由你自己判断。</p><p>真实模式：配置 <code>FORKLIGHT_MODEL</code> 和 <code>FORKLIGHT_BASE_URL</code> 后运行 <code>python server.py</code>。详细步骤见中英文 README。GitHub Pages 上的静态演示不能使用本地模型桥接服务。</p>',
    settingsNote: '下次重新开始时生效。演示模式使用固定的人工编写续文。', saveSettings: '保存设置',
    demoBadge: '人工编写演示', liveBadge: '模型生成记录', original: '初始路线', path: '路线', selected: '已选片段',
    candidate: '候选文本', probability: '概率', current: '当前选择', fork: '创建分岔',
    noTrace: '这个片段没有候选数据，试试带下划线的词。',
    demoNote: '故事片段与概率为人工编写的示意数据，并非真实模型输出。',
    liveNote: '返回的候选可能只覆盖部分词表，概率之和不一定为 100%。',
    overBudget: '超出预算', notReplayable: '无演示续文', noProbability: '无概率数据',
    choose: '在故事中选择一个片段，查看其他可能。', compareEmpty: '先创建一条岔路，就可以与原文对比。',
    baseline: '初始路线', edited: '当前路线', demoModel: '人工编写示例 · 非模型',
    offline: '真实模式需要本地 Python 服务及文本续写模型。设置 FORKLIGHT_MODEL 后重新运行 python server.py。现在可以先探索离线演示。',
    connected: '本地服务已配置，模型：', liveMission: '用尽可能少的绕路预算，改变续文的方向。',
    working: '正在生成续文……', created: '新路线已生成，原路线仍然保留。',
    exported: '实验已导出，文件包含提示词和生成文本。', imported: '实验已恢复。',
    settingsSaved: '设置已保存，点击「重新开始」后生效。', loaded: '新的故事，点击带下划线的片段开始分岔。',
    unavailable: '请先配置模型并启动本地服务，再使用真实模式。',
    emptyCompletion: '模型没有返回文本，请修改提示词或检查停止参数。',
    branchLimit: '本次实验已达到 64 条路线，请导出后重新开始。',
    example: '真实 Qwen 示例', recorded: '已加载真实 Qwen 实验记录。可离线查看和对比；生成新续文需要配置模型。',
    recordedScene: '真实模型记录', tokenHintLive: '点击 token 查看模型返回的候选。创建新分岔需要配置模型。',
  },
};
const sceneChinese = {
  observatory: ['最后的天文台', '让第一次接触，像回家一样温暖。'],
  garden: ['玻璃花园', '把一场孤独的实验，变成一场庆祝。'],
  letter: ['明天的来信', '给未来多一点勇气。'],
};
let language = 'en';
try { language = localStorage.getItem('forklight-language') === 'zh' ? 'zh' : 'en'; } catch {}
let session, selectedIndex = 0, compare = false, busy = false, mode = 'demo';
let config = {live: false}, settings = {budget: 8, temperature: 0.8, seed: 42};
let scenarioId = scenarios[0].id;
const t = key => words[language][key] || key;
const active = () => session?.branches.find(branch => branch.id === session.activeId);
const scene = () => scenarios.find(item => item.id === scenarioId);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function firstChoice(branch) {
  return Math.max(0, branch.tokens.findIndex(token => token.alternatives.length > 1));
}

function newDemo() {
  const selected = scene();
  session = addRoot(createSession({...settings, prompt: selected.prompt}), completeDemo(selected.prompt, selected.id));
  selectedIndex = firstChoice(active());
  compare = false;
  render();
}

function renderLanguage() {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  // Only our own translation constants enter innerHTML; model text always uses textContent.
  document.querySelectorAll('[data-i18n]').forEach(node => { node.innerHTML = t(node.dataset.i18n); });
  $('language').textContent = language === 'zh' ? 'EN' : '中文';
  $('language').setAttribute('aria-label', language === 'zh' ? 'Switch to English' : '切换为中文');
  $('scenario').replaceChildren(...scenarios.map(item => {
    const option = element('option', '', language === 'zh' ? sceneChinese[item.id][0] : item.title);
    option.value = item.id;
    return option;
  }));
  $('scenario').value = scenarioId;
  if (session.source === 'live' && mode === 'demo') {
    const option = element('option', '', t('recordedScene'));
    option.value = 'recorded';
    option.disabled = true;
    $('scenario').append(option);
    $('scenario').value = 'recorded';
  }
}

function render() {
  renderLanguage();
  const branch = active();
  $('demo-mode').classList.toggle('selected', mode === 'demo');
  $('live-mode').classList.toggle('selected', mode === 'live');
  $('demo-mode').setAttribute('aria-pressed', mode === 'demo');
  $('live-mode').setAttribute('aria-pressed', mode === 'live');
  $('live-panel').hidden = mode !== 'live';
  $('connection').textContent = config.live ? t('connected') + config.model : t('offline');
  $('generate').disabled = busy || !config.live;
  $('generate').setAttribute('aria-busy', busy);
  $('scenario').disabled = mode === 'live' || busy;
  for (const id of ['restart', 'import', 'example', 'demo-mode', 'live-mode']) $(id).disabled = busy;
  $('mission').textContent = session.source === 'demo' && scene()
    ? (language === 'zh' ? sceneChinese[scenarioId][1] : scene().mission) : t('liveMission');
  $('path-count').textContent = String(session.branches.length).padStart(2, '0');
  $('paths').replaceChildren(...session.branches.map((item, index) => {
    const button = element('button', 'route' + (item.id === session.activeId ? ' active' : ''));
    button.disabled = busy;
    button.setAttribute('aria-pressed', item.id === session.activeId);
    button.append(element('span', 'node'));
    const label = element('span');
    label.append(element('strong', '', index === 0 ? t('original') : `${t('path')} ${String(index).padStart(2, '0')}`));
    label.append(element('small', '', `${item.totalCost.toFixed(2)} bits`));
    const parentIndex = session.branches.findIndex(parent => parent.id === item.parentId);
    button.title = item.forcedText ? `${parentIndex === 0 ? t('original') : t('path') + ' ' + parentIndex}: ${item.forcedText}` : t('original');
    button.append(label);
    button.onclick = () => { session = selectBranch(session, item.id); selectedIndex = firstChoice(active()); render(); };
    return button;
  }));
  $('remaining').textContent = remainingBudget(session).toFixed(2);
  $('budget-total').textContent = ' / ' + session.budget;
  $('budget-meter').style.width = `${session.budget ? remainingBudget(session) / session.budget * 100 : 0}%`;
  $('prompt-display').textContent = session.prompt;
  $('tokens').replaceChildren(...(branch?.tokens || []).map((token, index) => {
    const available = token.alternatives.some(item => item.text !== token.text);
    const button = element('span', 'token' + (available ? ' available' : '') +
      (index === selectedIndex ? ' selected' : '') + (token.forced ? ' forced' : ''), token.text);
    button.setAttribute('role', 'button');
    button.tabIndex = busy ? -1 : 0;
    button.setAttribute('aria-disabled', busy);
    button.setAttribute('aria-pressed', index === selectedIndex);
    button.onclick = () => {
      if (!busy) {
        selectedIndex = index;
        render();
        $('tokens').children[index].focus({preventScroll: true});
      }
    };
    button.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
    };
    return button;
  }));
  const demo = session.source === 'demo';
  document.querySelector('[data-i18n="tokenHint"]').textContent = t(demo ? 'tokenHint' : 'tokenHintLive');
  $('source-badge').textContent = t(demo ? 'demoBadge' : 'liveBadge');
  $('source-badge').classList.toggle('live', !demo);
  $('model-label').textContent = demo ? t('demoModel') : branch?.model || config.model || '';
  $('run-meta').textContent = demo ? '3 scenes · offline' : `T ${session.temperature} · seed ${session.seed}`;
  $('story-view').hidden = compare;
  $('compare-view').hidden = !compare;
  $('story-tab').classList.toggle('selected', !compare);
  $('compare-tab').classList.toggle('selected', compare);
  $('story-tab').setAttribute('aria-pressed', !compare);
  $('compare-tab').setAttribute('aria-pressed', compare);
  renderInspector(branch);
  renderComparison(branch);
}

function renderInspector(branch) {
  const box = $('inspector');
  box.replaceChildren();
  const token = branch?.tokens[selectedIndex];
  if (!token) { box.append(element('p', 'empty', t('choose'))); return; }
  box.append(element('div', 'selected-word', '“' + token.text.trim() + '”'));
  box.append(element('div', 'selected-label', `${t('selected')} · ${String(selectedIndex + 1).padStart(2, '0')}`));
  if (!token.alternatives.length) box.append(element('p', 'empty', t('noTrace')));
  else {
    const header = element('div', 'candidates-label');
    header.append(element('span', '', t('candidate')), element('span', '', t('probability')));
    box.append(header);
  }
  // Only edits before this position survive a new fork. Later detours are refunded.
  const retained = branch.interventions.filter(edit => edit.index < selectedIndex).reduce((sum, edit) => sum + edit.cost, 0);
  for (const alternative of [...token.alternatives].sort((a, b) => (b.logprob ?? -Infinity) - (a.logprob ?? -Infinity))) {
    const cost = candidateCost(token, alternative);
    const current = token.text === alternative.text;
    const prefix = session.prompt + branch.tokens.slice(0, selectedIndex).map(item => item.text).join('') + alternative.text;
    const replayable = session.source === 'live' || canCompleteDemo(prefix, scenarioId);
    const affordable = cost !== null && retained + cost <= session.budget + 1e-9;
    const button = element('button', 'candidate' + (current ? ' current' : ''));
    button.disabled = busy || current || !replayable || !affordable || session.branches.length >= 64 || (session.source === 'live' && !config.live);
    const probability = alternative.logprob === null ? null : Math.exp(alternative.logprob) * 100;
    const fill = element('span', 'candidate-fill');
    fill.style.width = `${probability || 0}%`;
    const top = element('span', 'candidate-top');
    top.append(element('span', 'candidate-name', alternative.text.trim() || '␠'),
      element('span', 'candidate-prob', probability === null ? '—' : `${probability.toFixed(1)}%`));
    const detail = element('span', 'candidate-detail');
    const label = current ? 'current' : cost === null ? 'noProbability' : !affordable ? 'overBudget' : !replayable ? 'notReplayable' : 'fork';
    detail.append(element('span', '', t(label)), element('span', 'cost', current ? '—' : cost === null ? '—' : `+${cost.toFixed(2)} bits`));
    button.append(fill, top, detail);
    button.onclick = () => takeFork(alternative);
    box.append(button);
  }
  box.append(element('p', 'inspector-note', t(session.source === 'demo' ? 'demoNote' : 'liveNote')));
  if (session.branches.length >= 64) box.append(element('p', 'inspector-note', t('branchLimit')));
}

function renderComparison(branch) {
  const box = $('compare-view');
  box.replaceChildren();
  if (!branch || !branch.parentId) { box.append(element('p', 'compare-tip', t('compareEmpty'))); return; }
  const root = session.branches[0];
  let common = 0;
  while (common < Math.min(root.text.length, branch.text.length) && root.text[common] === branch.text[common]) common++;
  // A matching UTF-16 high surrogate is not a complete matching character.
  if (common && /[\uD800-\uDBFF]/.test(root.text[common - 1])) common--;
  const columns = element('div', 'compare-columns');
  for (const [label, text] of [[t('baseline'), root.text], [t('edited'), branch.text]]) {
    const column = element('div');
    column.append(element('h3', '', label), document.createTextNode(text.slice(0, common)), element('mark', '', text.slice(common)));
    columns.append(column);
  }
  box.append(columns);
}

async function completion(prompt) {
  if (session.source === 'demo') return completeDemo(prompt, scenarioId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 65000);
  try {
    const response = await fetch('api/complete', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({prompt, temperature: session.temperature, seed: session.seed, max_tokens: 64}), signal: controller.signal});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  } finally { clearTimeout(timer); }
}

async function takeFork(alternative) {
  if (busy) return;
  if (session.branches.length >= 64) { status(t('branchLimit'), true); return; }
  const branch = active();
  const index = selectedIndex;
  const prompt = session.prompt + branch.tokens.slice(0, index).map(token => token.text).join('') + alternative.text;
  busy = true;
  status(t('working'));
  render();
  try {
    const tail = await completion(prompt);
    session = forkBranch(session, branch.id, index, alternative, tail);
    selectedIndex = index;
    status(t('created'));
  } catch (error) { status(error.message, true); }
  finally { busy = false; render(); }
}

async function generate() {
  if (busy || !config.live) { status(t('unavailable'), true); return; }
  const previous = session;
  try {
    session = createSession({...settings, prompt: $('prompt').value, source: 'live'});
    busy = true;
    status(t('working'));
    render();
    const result = await completion(session.prompt);
    session = addRoot(session, result);
    selectedIndex = firstChoice(active());
    compare = false;
    status(result.tokens.length ? t('created') : t('emptyCompletion'), !result.tokens.length);
  } catch (error) { session = previous; status(error.message, true); }
  finally { busy = false; render(); }
}

$('scenario').onchange = () => { scenarioId = $('scenario').value; newDemo(); status(t('loaded')); };
$('demo-mode').onclick = () => { mode = 'demo'; if (session.source !== 'demo') newDemo(); else render(); };
$('live-mode').onclick = () => { mode = 'live'; render(); };
$('restart').onclick = () => { if (mode === 'live') generate(); else { newDemo(); status(t('loaded')); } };
$('generate').onclick = generate;
$('story-tab').onclick = () => { compare = false; render(); };
$('compare-tab').onclick = () => { compare = true; render(); };
$('language').onclick = () => {
  language = language === 'en' ? 'zh' : 'en';
  try { localStorage.setItem('forklight-language', language); } catch {}
  status('');
  render();
};
for (const id of ['help', 'math-help']) $(id).onclick = () => $('help-dialog').showModal();
$('settings').onclick = () => $('settings-dialog').showModal();
document.querySelectorAll('dialog .close').forEach(button => { button.onclick = () => button.closest('dialog').close(); });
$('settings-form').onsubmit = event => {
  event.preventDefault();
  settings = {budget: Number($('budget-input').value), temperature: Number($('temperature-input').value), seed: Number($('seed-input').value)};
  $('settings-dialog').close();
  status(t('settingsSaved'));
};
$('export').onclick = () => {
  try {
    const blob = new Blob([exportSession(session)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = `forklight-${scenarioId || 'live'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status(t('exported'));
  } catch (error) { status(error.message, true); }
};
$('import').onclick = () => $('import-file').click();
$('example').onclick = async () => {
  if (busy) return;
  busy = true;
  render();
  try {
    const response = await fetch('examples/qwen-session.json');
    if (!response.ok) throw new Error('The recorded example could not be loaded.');
    session = importSession(await response.text());
    mode = 'demo';
    selectedIndex = active().forkIndex ?? firstChoice(active());
    $('prompt').value = session.prompt;
    compare = true;
    status(t('recorded'));
  } catch (error) { status(error.message, true); }
  finally { busy = false; render(); }
};
$('import-file').onchange = async () => {
  const file = $('import-file').files[0];
  if (!file) return;
  if (busy) { $('import-file').value = ''; return; }
  busy = true;
  render();
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Session files must be smaller than 2 MB.');
    const restored = importSession(await file.text());
    if (!restored.branches.length) throw new Error('This experiment has no paths.');
    const matched = scenarios.find(item => item.prompt === restored.prompt);
    if (restored.source === 'demo' && !matched) throw new Error('Unknown demo scene.');
    session = restored;
    mode = session.source;
    scenarioId = matched?.id || scenarios[0].id;
    selectedIndex = firstChoice(active());
    compare = false;
    if (mode === 'live') $('prompt').value = session.prompt;
    status(t('imported'));
    render();
  } catch (error) { status(error.message, true); }
  finally { $('import-file').value = ''; busy = false; render(); }
};

newDemo();
// The optional bridge binds to loopback. Public static demos never probe an API.
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  fetch('api/config').then(response => response.ok ? response.json() : {live: false})
    .then(value => { config = value; render(); }).catch(() => {});
}
