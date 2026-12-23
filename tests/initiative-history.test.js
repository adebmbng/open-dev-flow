'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const stages = [
  { id: 'discovery', role: 'discovery', title: 'Discovery & Q&A', artifacts: ['discovery'] },
  { id: 'planning', role: 'service', title: 'Technical plan', artifacts: ['plan', 'test-data'] },
  { id: 'implementation', role: 'service', title: 'Implementation PR', artifacts: ['plan', 'test-data'] },
  { id: 'new-automation', role: 'api', title: 'New automation', artifacts: ['plan', 'test-data'] },
];
const sessions = {
  A: [{ id: 'session-a-older', stage: 'discovery', provider: 'codex', status: 'running', created: '2025-12-01T00:00:00Z', native_id: 'native-older', cwd: '/a' }, { id: 'session-a', stage: 'discovery', provider: 'claude', status: 'running', created: '2026-01-01T00:00:00Z', native_id: 'native-a', cwd: '/a' }, { id: 'session-a-finished', stage: 'discovery', provider: 'codex', status: 'exited', created: '2026-02-01T00:00:00Z', native_id: 'native-finished', cwd: '/a' }],
  B: [{ id: 'session-b', stage: 'discovery', provider: 'claude', status: 'running', created: '2026-01-02T00:00:00Z', native_id: 'native-b', cwd: '/b' }, { id: 'session-b-impl', stage: 'implementation', provider: 'claude', status: 'running', created: '2026-01-03T00:00:00Z', native_id: 'native-b-impl', cwd: '/b' }],
};
function response(value) { return { ok: true, status: 200, json: async () => value, text: async () => '' }; }
async function eventually(predicate) {
  for (let n = 0; n < 100; n++) { if (predicate()) return; await new Promise(r => setTimeout(r, 10)); }
  throw Error('Timed out waiting for the workspace UI');
}

test('switching initiatives keeps history scoped to the selected step and attaches the correct session', async () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:3210/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, sockets = [], notices = [], notificationPolls = [];
  let eventRequests = 0;
  w.Notification = class { static permission = 'default'; static async requestPermission(){ this.permission = 'granted'; return 'granted'; } constructor(title, options){notices.push({title,...options});} close(){} };
  w.setInterval = fn => { notificationPolls.push(fn); return notificationPolls.length; };
  w.clearInterval = () => {};
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; };
  const boot = { token: 'test', workflowCustomization: true, workflowStepInsertion: true, captureRecovery: true, explicitPrReview: true, stages, kinds: ['discovery','plan','test-data','implementation','baseline-api','new-automation'], roles: ['discovery','service','api','ui'], providers: { claude: true } };
  const changes = ['A', 'B'].map(id => ({ id, title: `Initiative ${id}`, description: '' }));
  changes[1].jira_url = 'https://example.org/browse/DEV-123';
  w.localStorage.setItem('open-dev-flow-last-initiative', 'B');
  const workflows = { A: stages.filter(s => s.id !== 'new-automation').map(s => s.id), B: stages.map(s => s.id) };
  w.fetch = async (url, options) => {
    if (url === '/api/sessions/session-b-impl' && options.method === 'DELETE') {
      sessions.B[1].status = 'closed';
      return response({ok:true});
    }
    if (url === '/api/bootstrap') return response(boot);
    if (url === '/api/agent-status') return response({sessions:Object.entries(sessions).flatMap(([changeId,items])=>items.filter(x=>x.status==='running').map(x=>({...x,change_id:changeId,activity:x.id==='session-b'?'attention':'working'})))});
    if (String(url).startsWith('/api/agent-events')) { eventRequests++; return response(eventRequests===1?{epoch:'test',cursor:0,events:[]}:eventRequests===2?{epoch:'test',cursor:1,events:[{sequence:1,sessionId:'done',stage:'discovery',title:'Other initiative',type:'session-exit',code:0}]}:{epoch:'test',cursor:2,events:[{sequence:2,sessionId:'needs-input',stage:'discovery',title:'Other initiative',type:'agent-attention',code:null}]}); }
    if (url === '/api/changes') return response(changes);
    const match = String(url).match(/^\/api\/changes\/([AB])(?:\/(.*))?$/);
    if (match) {
      const [, id, rest] = match;
      if (rest === 'workflow/steps' && options?.method === 'POST') { const body = JSON.parse(options.body); workflows[id].splice(body.position, 0, body.stage); return response({ workflow: workflows[id] }); }
      if (!rest) return response({ ...changes.find(c => c.id === id), workflow: workflows[id].slice(), stages: [{stage:'planning',status:'completed'}], repos: [], artifacts: [], approval: null, sessions: sessions[id] });
      if (rest === 'overlaps') return response([]);
      if (rest === 'shell') return response(null);
      if (rest.startsWith('artifacts/')) return response([]);
    }
    if (String(url).match(/^\/api\/sessions\/.*\/capture$/)) return response(null);
    throw Error(`Unexpected request: ${url}`);
  };
  class MockSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
    send(data) { this.sent.push(data); }
    close() { this.readyState = 3; setTimeout(() => this.onclose?.(), 0); }
  }
  w.WebSocket = MockSocket;
  w.Terminal = class { constructor() { this.options = {}; } loadAddon() {} open() {} reset() {} onData(fn) { this.input = fn; } attachCustomKeyEventHandler() {} focus() {} };
  w.FitAddon = { FitAddon: class { fit() {} } };
  w.ResizeObserver = class { observe() {} };
  w.mermaid = { initialize() {}, mermaidAPI: { defaultConfig: { secure: [] } } };
  w.DOMPurify = { sanitize: x => x };
  w.marked = { parse: x => x };
  w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(root, 'public/terminal-mobile.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
  w.eval(['sessions','workflow','artifacts','app'].map(name=>fs.readFileSync(path.join(root, 'public/'+name+'.js'), 'utf8')).join('\n'));
  try {
    await eventually(() => w.document.querySelector('[data-change="A"]'));
    await eventually(() => w.document.querySelector('[data-overview-session="session-b"]'));
    assert.match(w.document.querySelector('[data-overview-session="session-b"]').textContent,/Needs attention/);
    assert.match(w.document.querySelector('[data-stage="discovery"]').textContent, /Needs attention/);
    assert.match(w.document.querySelector('[data-stage="implementation"]').textContent, /Working/);
    assert.equal(w.document.querySelector('#workflow-progress').value, 1);
    assert.equal(w.document.querySelector('#workflow-progress').max, 4);
    assert.equal(w.document.title, 'Initiative B · open-dev-flow');
    const search = w.document.querySelector('#initiative-search');
    const filter = w.document.querySelector('#initiative-filter');
    const visibleIds = () => [...w.document.querySelectorAll('[data-change]')].map(b => b.dataset.change);
    filter.value = 'input';
    filter.dispatchEvent(new w.Event('change'));
    assert.deepEqual(visibleIds(), ['B']);
    search.value = ' initiative A ';
    search.dispatchEvent(new w.Event('input'));
    assert.deepEqual(visibleIds(), []);
    assert.equal(w.document.querySelector('#initiative-results').textContent, 'No matching initiatives');
    assert.equal(w.document.querySelector('#title').textContent, 'Initiative B');
    search.value = 'dev-123';
    search.dispatchEvent(new w.Event('input'));
    assert.deepEqual(visibleIds(), ['B']);
    w.document.querySelector('#reset-filters').click();
    assert.deepEqual(visibleIds(), ['A', 'B']);
    assert.equal(w.document.activeElement, search);
    w.document.querySelector('#notifications-toggle').click();
    await eventually(() => eventRequests === 1 && notificationPolls.length === 1);
    notificationPolls[0]();
    await eventually(() => notices.length === 1);
    assert.equal(notices[0].title, 'Other initiative');
    assert.match(notices[0].body, /agent session ended/);
    notificationPolls[0]();
    await eventually(() => notices.length === 2);
    assert.match(notices[1].body, /may need your attention/);
    w.document.querySelector('#notifications-toggle').click();
    assert.equal(w.document.querySelector('#notifications-toggle').textContent, 'Enable notifications');

    w.document.querySelector('[data-change="A"]').click();
    await eventually(() => w.document.querySelector('#history-list').textContent.includes('native-a'));
    assert.equal(w.localStorage.getItem('open-dev-flow-last-initiative'), 'A');
    const runningButtons = [...w.document.querySelectorAll('#active-session-list [data-session-attach]')];
    assert.deepEqual(runningButtons.map(button=>button.dataset.sessionAttach), ['session-a','session-a-older']);
    assert.match(w.document.querySelector('#active-session-list').textContent, /Latest/);
    assert.equal(w.document.querySelector('#active-session-list').textContent.includes('native-finished'), false);

    w.document.querySelector('#repos-button').click();
    for (const role of ['api','ui']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, true);
    for (const role of ['discovery','service']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, false);
    assert.equal(w.document.querySelector('#repo-summary').textContent.includes('api'), false);
    assert.equal(w.document.querySelector('#selection input[value="new-automation"]'), null);
    assert.ok(w.document.querySelector('#selection input[value="plan"]'));
    w.document.querySelector('#repo-dialog').open = false;
    w.document.querySelector('#add-step').click();
    await eventually(() => w.document.querySelector('#add-step-dialog').open);
    assert.equal(w.document.querySelector('#add-step-choice').value, 'new-automation');
    w.document.querySelector('#add-step-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await eventually(() => w.document.querySelector('[data-stage="new-automation"]'));
    assert.equal(w.document.querySelector('#add-step-dialog').open, false);
    w.document.querySelector('[data-session-attach="session-a"]').click();
    await eventually(() => sockets.length === 1 && sockets[0].readyState === 1);
    assert.match(sockets[0].url, /id=session-a/);
    assert.equal(w.document.querySelector('[data-session-attach="session-a"]').disabled, true);
    w.document.querySelector('[data-tab="history"]').click();
    w.document.querySelector('[data-overview-session="session-b"]').click();
    await eventually(() => w.document.querySelector('#title').textContent === 'Initiative B' && w.document.querySelector('#history-list').textContent.includes('native-b'));
    await eventually(() => sockets.length === 2 && sockets[1].readyState === 1);
    assert.match(sockets[1].url,/id=session-b/);
    w.document.querySelector('#repos-button').click();
    for (const role of ['api','ui']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, false);
    w.document.querySelector('#repo-dialog').open = false;
    assert.ok(w.document.querySelector('#selection input[value="new-automation"]'));
    assert.equal(sockets[0].readyState, 3, 'switching initiatives detaches A');
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-a'), false);
    assert.equal(w.document.querySelector('[data-session-attach="session-a"]'), null);
    assert.ok(w.document.querySelector('[data-session-attach="session-b"]'));
    assert.equal(w.document.querySelector('[data-session-attach="session-b-impl"]'), null);
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-b-impl'), false, 'other steps are excluded');
    assert.equal(w.document.querySelector('#handoff').hidden, false, 'Overview opens the session tab');
    w.document.querySelector('[data-stage="implementation"]').click();
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-b-impl'), true);
    assert.ok(w.document.querySelector('[data-session-attach="session-b-impl"]'));
    assert.equal(w.document.querySelector('[data-session-attach="session-b"]'), null);
    assert.equal(w.document.querySelector('[data-attach="session-b"]'), null);
    w.document.querySelector('[data-attach="session-b-impl"]').click();
    await eventually(() => sockets.length === 3 && sockets[2].readyState === 1);
    assert.match(sockets[2].url, /id=session-b-impl/);
    assert.equal(w.document.querySelector('#stage-title').textContent, 'Implementation PR');
    assert.equal(w.document.querySelector('#handoff').hidden, false);
    const close = w.document.querySelector('[data-session-close="session-b-impl"]');
    w.confirm = () => false;
    close.click();
    assert.equal(sessions.B[1].status, 'running');
    w.confirm = () => true;
    close.click();
    await eventually(() => !w.document.querySelector('[data-session-close="session-b-impl"]'));
    assert.match(w.document.querySelector('#history-list').textContent, /closed/);
    assert.equal(sessions.B[0].status, 'running');
    w.document.querySelector('[data-stage="planning"]').click();
    assert.match(w.document.querySelector('#step-next-action').textContent,/Go to Implementation/);
    sessions.B.push({id:'engineer',stage:'initiative-engineer',provider:'codex',status:'running'});
    w.document.querySelector('#refresh-sessions').click();
    await eventually(()=>w.document.querySelector('[data-overview-session="engineer"]'));
    w.document.querySelector('[data-overview-session="engineer"]').click();
    await eventually(()=>sockets.at(-1).url.includes('id=engineer') && sockets.at(-1).readyState===1);
    const editor=w.document.querySelector('#artifact-content');
    await eventually(()=>!editor.readOnly);
    editor.value='Private draft';
    editor.dispatchEvent(new w.Event('input'));
    sessions.B.at(-1).status='exited';
    sockets.at(-1).onmessage({data:JSON.stringify({type:'exit',code:0})});
    await eventually(()=>!w.document.querySelector('[data-overview-session="engineer"]'));
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(editor.value,'Private draft');
  } finally { dom.window.close(); }
});
