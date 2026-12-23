'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-browser-'));
process.env.WORKFLOW_DATA_DIR = temp;
const bin = path.join(temp, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\necho "Fixture session"\nread input\n', { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const { server, db } = require('../../server');

async function run() {
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, colorScheme: 'light' });
    page.setDefaultTimeout(6000);
    // termen is the default, so it runs without a saved choice.
    const engine = process.env.TERMINAL_ENGINE || 'termen';
    if (engine !== 'termen')
      await page.addInitScript((name) => {
        if (!localStorage.getItem('open-dev-flow-terminal-engine'))
          localStorage.setItem('open-dev-flow-terminal-engine', name);
      }, engine);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const { token } = await (await fetch(base + '/api/bootstrap')).json();
    async function api(route, body, method = 'POST') {
      const response = await fetch(base + '/api/changes' + route, {
        method,
        headers: { 'content-type': 'application/json', 'x-workflow-token': token },
        body: JSON.stringify(body),
      });
      assert.ok(response.ok, await response.clone().text());
      return response.json();
    }
    const { id: other } = await api('', { title: 'Retry failed exports', workflow: ['debug-issue', 'planning'] });
    await api('/' + other + '/stages/debug-issue', { status: 'blocked' }, 'PUT');
    const { id } = await api('', {
      title: 'Appointment reminders',
      description: 'Send a reminder before each appointment and let customers opt out.',
      workflow: ['discovery', 'planning', 'implementation', 'implementation-review'],
    });
    await api('/' + id + '/stages/discovery', { status: 'completed' }, 'PUT');
    for (const content of [
      '# Reminders\nSend a reminder.',
      '# Reminders\nSend a reminder 24 hours before the appointment.',
    ]) {
      await api('/' + id + '/artifacts/discovery', { content }, 'PUT');
    }
    await page.goto(base);
    await page.locator('[data-change="' + id + '"]').click();
    await page.locator('#step-next-action').filter({ hasText: 'Go to' }).waitFor();
    await page.click('[data-tab="artifacts"]');
    await page.click('#compare-artifact');
    assert.match(await page.innerText('#changes-preview ins'), /24 hours/);
    await page.click('#edit-artifact');
    await page.fill(
      '#artifact-content',
      '# Reminder schedule\n\nSend a reminder **24 hours** before the appointment. Skip customers who opt out.',
    );
    await page.click('[data-stage="planning"]');
    await page.click('#edit-artifact');
    await page.fill('#artifact-content', 'Plan draft');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#artifact-content').value === 'Plan draft');
    assert.ok(await page.isVisible('#artifact-content'));
    await page.click('[data-stage="discovery"]');
    await page.waitForFunction(
      () =>
        document.querySelector('#artifact-content').value ===
        '# Reminder schedule\n\nSend a reminder **24 hours** before the appointment. Skip customers who opt out.',
    );
    await page.click('#save-artifact');
    await page.locator('#toast').filter({ hasText: 'Artifact saved' }).waitFor();
    await page.click('#read-artifact');
    assert.equal(await page.isVisible('#draft-notice'), false);
    await page.click('#automation-settings summary');
    assert.equal(await page.inputValue('[data-mode="planning"]'), 'review');
    await page.click('#automation-settings summary');
    await page.click('#overview-counts [value="blocked"]');
    assert.equal(await page.locator('[data-change]').count(), 1);
    await page.click('#reset-filters');
    await page.click('.theme-toggle');
    await page.reload();
    await page.locator('#content').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    if (process.env.WORKSPACE_SCREENSHOT) await page.screenshot({ path: process.env.WORKSPACE_SCREENSHOT });
    // Multiple sessions on one initiative must fit their card, including long step labels.
    const mockSessions = ['discovery', 'planning', 'implementation', 'implementation-review'].map(
      (stage, i) => ({
        id: 'mobile-' + i,
        change_id: id,
        stage,
        provider: 'claude',
        activity: 'ready',
        created: new Date().toISOString(),
      }),
    );
    await page.route('**/api/agent-status', (route) => route.fulfill({ json: { sessions: mockSessions } }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const activeRows = page.locator('#changes [data-overview-session]');
    await activeRows.nth(3).waitFor();
    for (const width of [390, 320, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await activeRows.count(), 4);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.match(await page.innerText('#changes .selected'), /4 active/);
      assert.ok(
        await activeRows.evaluateAll((rows) =>
          rows.every((row) => {
            const card = row.closest('.initiative-list-item').getBoundingClientRect();
            const rect = row.getBoundingClientRect();
            return rect.height >= 44 && rect.bottom <= card.bottom + 1 && rect.right <= innerWidth;
          }),
        ),
        'All four sessions must be visible and tappable at ' + width,
      );
    }
    await page.click('.mobile-menu');
    assert.equal(await page.locator('.app-nav a:visible').count(), 4);
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('.app-nav'), false);
    await page.click('#initiative-switcher');
    assert.equal(await page.locator('[data-change]:visible').count(), 2);
    await page.click('#initiative-switcher');
    assert.equal(await page.locator('[data-overview-session]:visible').count(), 4);
    await page.unroute('**/api/agent-status');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator('#content').waitFor();
    for (const tab of ['handoff', 'artifacts', 'history', 'shell']) {
      await page.click('[data-tab="' + tab + '"]');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow on ' + tab,
      );
    }
    await page.click('#initiative-actions-toggle');
    await page.click('#archive');
    await page.locator('#title').filter({ hasText: 'Retry failed exports' }).waitFor();
    await page.click('#initiative-switcher');
    await page.selectOption('#initiative-filter', 'archived');
    await page.click('[data-change="' + id + '"]');
    await page.locator('#title').filter({ hasText: 'Appointment reminders' }).waitFor();
    await page.click('#initiative-actions-toggle');
    await page.locator('#archive').filter({ hasText: 'Restore' }).click();
    await page.locator('#archive').filter({ hasText: 'Archive' }).waitFor();
    // A real PTY with a local fixture checks reconnect without contacting a provider.
    await page.click('#initiative-switcher');
    await page.click('[data-change="' + other + '"]');
    await page.locator('#title').filter({ hasText: 'Retry failed exports' }).waitFor();
    await page.click('[data-tab="handoff"]');
    await page.selectOption('#provider', 'codex');
    await page.click('#launch');
    const connected = page.locator('#session-state').filter({ hasText: /^Connected$/ });
    await connected.waitFor();
    // Drop only the browser connection. The agent must keep running.
    await page.evaluate(() => socket.close());
    await page.locator('#session-state').filter({ hasText: 'Disconnected' }).waitFor();
    await connected.waitFor();
    await page.reload();
    await connected.waitFor();
    const screen = () =>
      page.waitForFunction(() => term.buffer.active.getLine(0)?.translateToString(true) === 'Fixture session');
    await screen();
    const original = await page.evaluate(() => ({ stage, attached }));
    await page.click('[data-stage]:not([data-stage="' + original.stage + '"])');
    assert.equal(await page.evaluate(() => attached), null);
    await page.click('[data-stage="' + original.stage + '"]');
    await connected.waitFor();
    assert.equal(await page.evaluate(() => attached), original.attached);
    await screen();
    // Switching engines keeps the running session.
    for (const name of [engine === 'xterm' ? 'termen' : 'xterm', engine]) {
      await Promise.all([page.waitForEvent('load'), page.selectOption('#terminal-engine', name)]);
      await connected.waitFor();
      await screen();
      assert.equal(await page.locator('#terminal .' + name).count(), 1);
    }
    const panel = page.locator('#agent-terminal-panel');
    const search = panel.locator('.terminal-search');
    if (engine === 'termen') {
      const input = search.locator('input');
      await page.click('#expand-terminal');
      await page.locator('#terminal textarea').focus();
      await page.keyboard.press('Control+Shift+F');
      await page.keyboard.type('SESSION');
      assert.equal(await search.locator('[role="status"]').innerText(), '1/1');
      assert.equal(await page.evaluate(() => term.getSelection()), 'session');
      await page.keyboard.type('x');
      assert.equal(await search.locator('[role="status"]').innerText(), 'No matches');
      // Escape closes the search only, and gives the keyboard back.
      await page.keyboard.press('Escape');
      assert.equal(await search.isVisible(), false);
      assert.ok(await panel.evaluate((el) => el.classList.contains('expanded')));
      assert.ok(await page.locator('#terminal textarea').evaluate((el) => el === document.activeElement));
      await page.click('#expand-terminal');
      await panel.getByRole('button', { name: 'Find', exact: true }).click();
      assert.ok(await input.evaluate((el) => el === document.activeElement));
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 960 });
        assert.ok(
          await search.evaluate((el) => {
            const box = el.getBoundingClientRect(), mount = el.parentElement.getBoundingClientRect();
            return box.left >= mount.left && box.right <= mount.right;
          }),
          'The search box must fit the terminal at ' + width,
        );
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await search.getByRole('button', { name: 'Close search (Escape)' }).click();
    } else {
      assert.equal(await search.count(), 0);
      assert.equal(await panel.getByRole('button', { name: 'Find', exact: true }).count(), 0);
    }
    assert.equal(await page.locator('[data-session-attach]').count(), 1);
    assert.equal(await page.locator('#handoff-settings').evaluate((el) => el.open), false);
    await page.click('[data-tab="artifacts"]');
    await page.click('#edit-artifact');
    await page.fill('#artifact-content', 'Draft before exit');
    await page.click('[data-tab="handoff"]');
    await page.locator('#terminal textarea').focus();
    await page.keyboard.press('Enter');
    await page.locator('#session-state').filter({ hasText: 'Exited' }).waitFor();
    await page.locator('[data-session-attach]').waitFor({ state: 'detached' });
    await page.click('[data-tab="artifacts"]');
    assert.equal(await page.inputValue('#artifact-content'), 'Draft before exit');
    // Check the shared theme without contacting external integrations.
    await page.route('**/api/**', (route) => route.abort());
    for (const route of ['custom-steps', 'prerequisites', 'pull-requests']) {
      await page.goto(base + '/' + route + '.html');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      await page.click('.mobile-menu');
      assert.ok(await page.isVisible('.theme-toggle'));
    }
    assert.deepEqual(errors, []);
    console.log('Workspace browser checks passed with ' + engine);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    db.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
