'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {once, on} = require('node:events');
const {WebSocket} = require('ws');

test('inbox scopes discovery, attribution, replies, and ended status to active peers', () => {
  const {createStepQuestions} = require('../step-questions');
  const active = new Set();
  const inbox = createStepQuestions({clientPath: '/fixture/client', isActive: session => active.has(session.sessionId)});
  const address = {address: '127.0.0.1', port: 3210};
  function participant(sessionId, stageId, initiativeId) {
    const identity = {sessionId, stageId, initiativeId, provider: 'codex'};
    const connection = inbox.connect(identity, address);
    active.add(sessionId);
    connection.open();
    return {identity, connection};
  }
  function request(user, body) {
    const credential = user?.connection.env.OPEN_DEV_FLOW_PEER_CREDENTIAL;
    const req = {body, socket: {remoteAddress: '127.0.0.1'}, get: name => name === 'x-step-inbox-credential' ? credential : undefined};
    const res = {
      code: 200,
      set() {},
      status(code) { this.code = code; return this; },
      json(data) { return {status: this.code, data: structuredClone(data)}; },
    };
    return inbox.handle(req, res);
  }

  const sender = participant('sender', 'discovery', 'one');
  const recipient = participant('recipient', 'planning', 'one');
  const outsider = participant('outsider', 'planning', 'two');
  assert.equal(request(null, {action: 'peers'}).status, 403);
  assert.deepEqual(request(sender, {action: 'peers'}).data.peers, [recipient.identity]);
  assert.equal(request(sender, {action: 'ask', target: 'outsider', text: 'Wrong initiative'}).status, 404);
  active.delete('recipient');
  assert.equal(request(sender, {action: 'ask', target: 'recipient', text: 'Inactive'}).status, 404);
  active.add('recipient');

  const text = 'Synthetic input\n$(printf should-not-run)\r\u001b[2J';
  const result = request(sender, {action: 'ask', target: 'recipient', text, from: outsider.identity});
  assert.equal(result.status, 201);
  const {question} = result.data;
  assert.equal(question.text, text);
  assert.deepEqual(question.from, sender.identity);
  assert.deepEqual(request(recipient, {action: 'inbox'}).data.questions, [question]);
  assert.equal(request(outsider, {action: 'reply', target: question.id, text: 'Wrong initiative'}).status, 404);
  const reply = request(recipient, {action: 'reply', target: question.id, text: 'Synthetic answer'}).data.question;
  assert.equal(reply.status, 'answered');
  assert.deepEqual(reply.reply.from, recipient.identity);
  assert.equal(reply.reply.text, 'Synthetic answer');
  assert.deepEqual(request(sender, {action: 'inbox'}).data.questions, [reply]);

  const pending = request(sender, {action: 'ask', target: 'recipient', text: 'Pending'}).data.question;
  recipient.connection.close();
  assert.equal(request(recipient, {action: 'inbox'}).status, 403);
  assert.equal(request(sender, {action: 'inbox'}).data.questions.find(item => item.id === pending.id).status, 'recipient-ended');
});

test('workflow step sessions discover peers and exchange attributed data without terminal injection', {timeout: 20000}, async t => {
  const dir = fs.mkdtempSync(path.join(__dirname, 'peer-fixture-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  process.env.WORKFLOW_DATA_DIR = dir;
  process.env.OPEN_DEV_FLOW_DEBUG_SKILL = path.join(dir, 'uninstalled-skill.md');
  process.env.PATH = bin + path.delimiter + process.env.PATH;
  // The synthetic provider invokes the real client on request. Unexpected terminal
  // input is recorded so the test detects injection even if nothing executes it.
  fs.writeFileSync(path.join(bin, 'codex'), String.raw`#!/usr/bin/env node
const readline = require('node:readline');
const {spawnSync} = require('node:child_process');
spawnSync('stty', ['-echo'], {stdio: 'inherit'});
console.log(process.argv[2].includes('untrusted reference data') ? 'GUIDED' : 'UNGUIDED');
readline.createInterface({input: process.stdin}).on('line', line => {
  if (line === 'EXIT') process.exit(0);
  if (!line.startsWith('TEST ')) return console.log('UNEXPECTED TERMINAL INPUT');
  const {args, input} = JSON.parse(line.slice(5));
  const result = spawnSync(process.execPath, [process.env.OPEN_DEV_FLOW_PEER_CLIENT, ...args], {input, encoding: 'utf8'});
  console.log('RESULT ' + (result.stdout || result.stderr).trim());
});
`, {mode: 0o755});

  const {server, db} = require('../server');
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({type: 'input', data: 'EXIT\r'}));
    }
    await Promise.allSettled(sockets.map(ws => ws.readyState === WebSocket.OPEN ?
      waitForMessage(ws, message => message.type === 'exit') : undefined));
    for (const ws of sockets) ws.terminate();
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(dir, {recursive: true, force: true});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  let token;
  async function api(url, method = 'GET', body) {
    const response = await fetch(base + url, {
      method,
      headers: {'Content-Type': 'application/json', 'X-Workflow-Token': token || ''},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {status: response.status, data: await response.json()};
  }
  token = (await api('/api/bootstrap')).data.token;
  async function initiative(title) {
    const change = await api('/api/changes', 'POST', {title, workflow: ['discovery', 'debug-issue', 'planning']});
    assert.equal(change.status, 200);
    assert.equal((await api(`/api/changes/${change.data.id}/repos/discovery`, 'PUT', {path: dir})).status, 200);
    return change.data.id;
  }
  async function start(change, stage) {
    const result = await api(`/api/changes/${change}/sessions`, 'POST', {stage, provider: 'codex'});
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const id = result.data.id;
    const ws = new WebSocket(base.replace('http', 'ws') + `/?id=${id}&token=${token}`, {headers: {origin: base}});
    sockets.push(ws);
    const guided = waitForMessage(ws, m => m.type === 'output' && /(?:UN)?GUIDED/.test(m.data));
    assert.match((await guided).data, /\bGUIDED\b/);
    async function peer(args, text) {
      const result = waitForMessage(ws, m => m.type === 'output' && m.data.startsWith('RESULT '));
      ws.send(JSON.stringify({type: 'input', data: 'TEST ' + JSON.stringify({args, input: JSON.stringify({text})}) + '\r'}));
      return JSON.parse((await result).data.slice(7));
    }
    async function stop() {
      const exit = waitForMessage(ws, m => m.type === 'exit');
      ws.send(JSON.stringify({type: 'input', data: 'EXIT\r'}));
      await exit;
      ws.close();
    }
    return {id, peer, stop};
  }

  assert.equal((await api('/api/step-questions', 'POST', {action: 'peers'})).status, 403);
  const change = await initiative('Local fixture');
  const other = await initiative('Other fixture');
  const sender = await start(change, 'discovery');
  const recipient = await start(change, 'debug-issue');
  const outsider = await start(other, 'debug-issue');
  const peers = (await sender.peer(['peers'])).peers;
  assert.deepEqual(peers, [{sessionId: recipient.id, stageId: 'debug-issue', initiativeId: change, provider: 'codex'}]);
  assert.match((await sender.peer(['ask', outsider.id], 'Wrong initiative')).error, /Target is unavailable/);
  assert.match((await sender.peer(['ask', sender.id], 'Same step')).error, /Target is unavailable/);

  const text = 'What does the fixture return?\n$(printf synthetic)\r\u001b[2J';
  const question = (await sender.peer(['ask', recipient.id], text)).question;
  assert.equal(question.text, text);
  assert.equal(question.from.sessionId, sender.id);
  assert.deepEqual((await recipient.peer(['inbox'])).questions, [question]);
  assert.deepEqual((await outsider.peer(['inbox'])).questions, []);
  assert.match((await outsider.peer(['reply', question.id], 'Wrong participant')).error, /not found/);
  assert.match((await sender.peer(['reply', question.id], 'Wrong direction')).error, /not found/);
  const answered = (await recipient.peer(['reply', question.id], 'Synthetic answer')).question;
  assert.equal(answered.reply.from.sessionId, recipient.id);
  assert.equal(answered.reply.text, 'Synthetic answer');
  assert.equal(answered.status, 'answered');
  assert.deepEqual((await sender.peer(['inbox'])).questions, [answered]);
  assert.match((await recipient.peer(['reply', question.id], 'Duplicate')).error, /closed/);
  for (const session of [sender, recipient]) {
    const log = fs.readFileSync(path.join(dir, session.id + '.log'), 'utf8');
    assert.doesNotMatch(log, /UNEXPECTED TERMINAL INPUT|\x1b\[2J/);
  }

  const pending = (await sender.peer(['ask', recipient.id], 'Will you be available?')).question;
  assert.equal((await api(`/api/changes/${change}/stages/debug-issue`, 'PUT', {status: 'completed'})).status, 200);
  assert.deepEqual((await sender.peer(['peers'])).peers, []);
  assert.match((await sender.peer(['ask', recipient.id], 'Inactive step')).error, /Target is unavailable/);
  assert.equal((await sender.peer(['inbox'])).questions.find(item => item.id === pending.id).status, 'peer-inactive');
  await recipient.stop();
  assert.equal((await sender.peer(['inbox'])).questions.find(item => item.id === pending.id).status, 'recipient-ended');
  assert.match((await sender.peer(['ask', recipient.id], 'Ended session')).error, /Target is unavailable/);
});

async function waitForMessage(ws, matches) {
  const timeout = AbortSignal.timeout(3000);
  for await (const [raw] of on(ws, 'message', {signal: timeout})) {
    const message = JSON.parse(raw);
    if (matches(message)) return message;
  }
}
