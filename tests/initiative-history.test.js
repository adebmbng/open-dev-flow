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
  A: [{ id: 'session-a', stage: 'discovery', provider: 'claude', status: 'running', created: '2026-01-01T00:00:00Z', native_id: 'native-a', cwd: '/a' }],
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
  const workflows = { A: stages.filter(s => s.id !== 'new-automation').map(s => s.id), B: stages.map(s => s.id) };
  w.fetch = async (url, options) => {
    if (url === '/api/bootstrap') return response(boot);
    if (String(url).startsWith('/api/agent-events')) { eventRequests++; return response(eventRequests===1?{epoch:'test',cursor:0,events:[]}:{epoch:'test',cursor:1,events:[{sequence:1,sessionId:'done',stage:'discovery',title:'Other initiative',type:'session-exit',code:0}]}); }
    if (url === '/api/changes') return response(changes);
    const match = String(url).match(/^\/api\/changes\/([AB])(?:\/(.*))?$/);
    if (match) {
      const [, id, rest] = match;
      if (rest === 'workflow/steps' && options?.method === 'POST') { const body = JSON.parse(options.body); workflows[id].splice(body.position, 0, body.stage); return response({ workflow: workflows[id] }); }
      if (!rest) return response({ ...changes.find(c => c.id === id), workflow: workflows[id].slice(), stages: [], repos: [], artifacts: [], approval: null, sessions: sessions[id] });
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
  w.eval(fs.readFileSync(path.join(root, 'public/app.js'), 'utf8'));
  try {
    await eventually(() => w.document.querySelector('[data-change="A"]'));
    w.document.querySelector('#notifications-toggle').click();
    await eventually(() => eventRequests === 1 && notificationPolls.length === 1);
    notificationPolls[0]();
    await eventually(() => notices.length === 1);
    assert.equal(notices[0].title, 'Other initiative');
    assert.match(notices[0].body, /agent session ended/);
    w.document.querySelector('#notifications-toggle').click();
    assert.equal(w.document.querySelector('#notifications-toggle').textContent, 'Enable notifications');

    w.document.querySelector('[data-change="A"]').click();
    await eventually(() => w.document.querySelector('#history-list').textContent.includes('native-a'));
    w.document.querySelector('#repos-button').click();
    for (const role of ['api','ui']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, true);
    for (const role of ['discovery','service']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, false);
    assert.equal(w.document.querySelector('#repo-summary').textContent.includes('api'), false);
    assert.equal(w.document.querySelector('#selection input[value="new-automation"]'), null);
    assert.ok(w.document.querySelector('#selection input[value="plan"]'));
    w.document.querySelector('#repo-dialog').open = false;
    w.document.querySelector('#add-step').click();
    assert.equal(w.document.querySelector('#add-step-choice').value, 'new-automation');
    w.document.querySelector('#add-step-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await eventually(() => w.document.querySelector('[data-stage="new-automation"]'));
    assert.equal(w.document.querySelector('#add-step-dialog').open, false);
    w.document.querySelector('[data-tab="history"]').click();
    w.document.querySelector('[data-attach="session-a"]').click();
    await eventually(() => sockets.length === 1 && sockets[0].readyState === 1);
    w.document.querySelector('[data-tab="history"]').click();
    w.document.querySelector('[data-change="B"]').click();
    await eventually(() => w.document.querySelector('#title').textContent === 'Initiative B' && w.document.querySelector('#history-list').textContent.includes('native-b'));
    w.document.querySelector('#repos-button').click();
    for (const role of ['api','ui']) assert.equal(w.document.querySelector(`#repo-form [name="${role}"]`).closest('label').hidden, false);
    w.document.querySelector('#repo-dialog').open = false;
    assert.ok(w.document.querySelector('#selection input[value="new-automation"]'));
    assert.equal(sockets[0].readyState, 3, 'switching initiatives detaches A');
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-a'), false);
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-b-impl'), false, 'other steps are excluded');
    assert.equal(w.document.querySelector('#history').hidden, false, 'History remains visible after switching');
    w.document.querySelector('[data-stage="implementation"]').click();
    assert.equal(w.document.querySelector('#history-list').textContent.includes('native-b-impl'), true);
    assert.equal(w.document.querySelector('[data-attach="session-b"]'), null);
    w.document.querySelector('[data-attach="session-b-impl"]').click();
    await eventually(() => sockets.length === 2 && sockets[1].readyState === 1);
    assert.match(sockets[1].url, /id=session-b-impl/);
    assert.equal(w.document.querySelector('#stage-title').textContent, 'Implementation PR');
    assert.equal(w.document.querySelector('#handoff').hidden, false);
  } finally { dom.window.close(); }
});
