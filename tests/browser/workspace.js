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
    const { id: other } = await api('', { title: 'Retry failed exports', workflow: ['debug-issue'] });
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
    await page.setViewportSize({ width: 390, height: 844 });
    for (const tab of ['handoff', 'artifacts', 'history', 'shell']) {
      await page.click('[data-tab="' + tab + '"]');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow on ' + tab,
      );
    }
    await page.click('#archive');
    await page.locator('#title').filter({ hasText: 'Retry failed exports' }).waitFor();
    await page.selectOption('#initiative-filter', 'archived');
    await page.click('[data-change="' + id + '"]');
    await page.locator('#archive').filter({ hasText: 'Restore' }).click();
    await page.locator('#archive').filter({ hasText: 'Archive' }).waitFor();
    // A real PTY with a local fixture checks reconnect without contacting a provider.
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
      assert.ok(await page.isVisible('.theme-toggle'));
    }
    assert.deepEqual(errors, []);
    console.log('Workspace browser checks passed');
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
