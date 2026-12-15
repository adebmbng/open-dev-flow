'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createJiraSubtasks } = require('../jira-subtasks');

test('creates one child and synchronizes start and completion after an uncertain create', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE changes (id TEXT PRIMARY KEY, jira_url TEXT);
    CREATE TABLE stages (change_id TEXT, stage TEXT, status TEXT, PRIMARY KEY(change_id, stage));
    INSERT INTO changes VALUES ('initiative', 'https://test.atlassian.net/browse/TEST-1');
  `);
  let created = 0;
  let category = 'new';
  const transitions = [];
  const response = body => Response.json(body);
  const worker = createJiraSubtasks(db, {
    JIRA_ORIGIN: 'https://test.atlassian.net', JIRA_EMAIL: 'user@example.com',
    JIRA_API_TOKEN: 'test-token', JIRA_SUBTASK_TYPE_ID: '42',
  }, async (url, options) => {
    const endpoint = new URL(url).pathname.split('/').slice(5).join('/');
    if (endpoint === 'TEST-1') {
      return response({ fields: { project: { id: '1' }, subtasks: created ? [{ key: 'TEST-2' }] : [] } });
    }
    if (endpoint === '' && options.method === 'POST') {
      assert.deepEqual(JSON.parse(options.body).fields.parent, { key: 'TEST-1' });
      created++;
      throw Error('Connection lost after creation');
    }
    if (endpoint === 'TEST-2') {
      return response({ key: 'TEST-2', fields: {
        labels: ['open-dev-flow-initiative-planning'], status: { statusCategory: { key: category } },
      } });
    }
    if (options.method === 'GET') {
      const next = category === 'new' ? 'indeterminate' : 'done';
      return response({ transitions: [{ id: next, to: { statusCategory: { key: next } } }] });
    }
    category = JSON.parse(options.body).transition.id;
    transitions.push(category);
    return new Response(null, { status: 204 });
  });
  db.exec("INSERT INTO jira_subtasks(change_id,stage,summary) VALUES ('initiative','planning','Technical plan')");
  await worker.tick();
  assert.equal(created, 1);
  const setStatus = db.prepare("INSERT OR REPLACE INTO stages VALUES ('initiative','planning',?)");
  setStatus.run('in progress');
  await worker.tick();
  setStatus.run('completed');
  await worker.tick();
  await worker.tick();
  assert.equal(created, 1);
  assert.deepEqual(transitions, ['indeterminate', 'done']);
  assert.deepEqual({ ...db.prepare('SELECT issue_key, synced, error FROM jira_subtasks').get() },
    { issue_key: 'TEST-2', synced: 'done', error: '' });
  db.close();
});
