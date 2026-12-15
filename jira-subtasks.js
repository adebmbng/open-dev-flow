'use strict';

function createJiraSubtasks(db, env = process.env, request = fetch) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jira_subtasks (
      change_id TEXT NOT NULL, stage TEXT NOT NULL, summary TEXT NOT NULL,
      issue_key TEXT NOT NULL DEFAULT '', attempted INTEGER NOT NULL DEFAULT 0,
      desired TEXT NOT NULL DEFAULT '', synced TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '', retry_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(change_id, stage)
    );
    CREATE TRIGGER IF NOT EXISTS jira_subtask_stage_status AFTER INSERT ON stages
    WHEN NEW.status IN ('in progress', 'completed')
    BEGIN
      UPDATE jira_subtasks SET
        desired = CASE NEW.status WHEN 'completed' THEN 'done' ELSE 'indeterminate' END,
        retry_at = 0
      WHERE change_id = NEW.change_id AND stage = NEW.stage;
    END;
  `);

  function configuration(storyUrl) {
    if (!storyUrl) throw Error('Enter a Jira story to create subtasks.');
    const story = new URL(storyUrl);
    if (env.JIRA_ORIGIN !== story.origin || !env.JIRA_EMAIL || !env.JIRA_API_TOKEN ||
        !/^\d+$/.test(env.JIRA_SUBTASK_TYPE_ID || '')) {
      throw Error('Configure Jira credentials, the matching Jira origin, and the subtask issue type on the workspace server.');
    }
    return story;
  }

  async function sync(row) {
    const story = configuration(row.jira_url);
    const parentKey = story.pathname.split('/').pop();
    const authorization = 'Basic ' + Buffer.from(env.JIRA_EMAIL + ':' + env.JIRA_API_TOKEN).toString('base64');
    async function jira(endpoint, body) {
      const response = await request(story.origin + '/rest/api/3/' + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: { authorization, accept: 'application/json', 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const error = Error(`Jira returned HTTP ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      if (response.status !== 204) return response.json();
    }

    let key = row.issue_key;
    if (!key) {
      const parent = await jira(`issue/${parentKey}?fields=project,subtasks`);
      const label = `open-dev-flow-${row.change_id}-${row.stage}`;
      if (row.attempted) {
        for (const child of parent.fields.subtasks || []) {
          const issue = await jira(`issue/${encodeURIComponent(child.key)}?fields=labels`);
          if (issue.fields.labels.includes(label)) {
            key = issue.key;
            break;
          }
        }
        if (!key) throw Error('Jira subtask creation could not be confirmed. Checking again automatically.');
      } else {
        const markAttempt = db.prepare('UPDATE jira_subtasks SET attempted=? WHERE change_id=? AND stage=? AND attempted=?');
        if (!markAttempt.run(1, row.change_id, row.stage, 0).changes) return;
        try {
          const issue = await jira('issue', { fields: {
            project: { id: parent.fields.project.id },
            parent: { key: parentKey },
            issuetype: { id: env.JIRA_SUBTASK_TYPE_ID },
            summary: row.summary,
            labels: [label],
          } });
          key = issue.key;
          if (!key) throw Error('Jira did not return the subtask key.');
        } catch (error) {
          if ([400, 401, 403, 404, 422, 429].includes(error.status)) {
            markAttempt.run(0, row.change_id, row.stage, 1);
          }
          throw error;
        }
      }
      db.prepare('UPDATE jira_subtasks SET issue_key=? WHERE change_id=? AND stage=?').run(key, row.change_id, row.stage);
    }

    if (row.desired && row.desired !== row.synced) {
      const issuePath = 'issue/' + encodeURIComponent(key);
      const issue = await jira(issuePath + '?fields=status');
      const current = issue.fields.status.statusCategory.key;
      const endpoint = issuePath + '/transitions';
      async function transitionTo(category) {
        const { transitions } = await jira(endpoint);
        const transition = transitions.find(item => item.isAvailable !== false && item.to.statusCategory.key === category);
        if (!transition) return false;
        await jira(endpoint, { transition: { id: transition.id } });
        return true;
      }
      if (current !== row.desired && !await transitionTo(row.desired)) {
        const completedViaProgress = row.desired === 'done' && current === 'new' &&
          await transitionTo('indeterminate') && await transitionTo('done');
        if (!completedViaProgress) {
          throw Error(`Jira has no available transition to ${row.desired === 'done' ? 'Done' : 'In Progress'} for ${key}.`);
        }
      }
    }
    db.prepare('UPDATE jira_subtasks SET synced=?, error=?, retry_at=0 WHERE change_id=? AND stage=?')
      .run(row.desired, '', row.change_id, row.stage);
  }

  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const pending = db.prepare(`
        SELECT s.*, c.jira_url FROM jira_subtasks s JOIN changes c ON c.id=s.change_id
        WHERE (s.issue_key='' OR s.desired<>s.synced) AND s.retry_at<=?
        ORDER BY s.retry_at LIMIT 10
      `).all(Date.now());
      for (const row of pending) {
        try {
          await sync(row);
        } catch (error) {
          db.prepare('UPDATE jira_subtasks SET error=?, retry_at=? WHERE change_id=? AND stage=?')
            .run(error.message, Date.now() + 30000, row.change_id, row.stage);
        }
      }
    } finally {
      running = false;
    }
  }

  return { configuration, tick };
}

module.exports = { createJiraSubtasks };
