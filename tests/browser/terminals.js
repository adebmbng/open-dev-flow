'use strict';
// Runs a stand-in agent in the terminals outside the workspace page. It never
// contacts GitHub or a provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-terminals-'));
const bin = path.join(temp, 'bin'), reviews = path.join(temp, 'reviews'), skill = path.join(temp, 'SKILL.md');
fs.mkdirSync(bin);
fs.mkdirSync(reviews);
fs.writeFileSync(skill, 'Test review guidance');
// Like the real agents, it asks for the kitty keyboard protocol. It prints what it receives.
fs.writeFileSync(
  path.join(bin, 'codex'),
  `#!${process.execPath}
process.stdin.setRawMode(true);
process.stdout.write('\\x1b[>1uFixture session\\r\\n');
process.stdin.on('data', data => process.stdout.write('got ' + JSON.stringify(String(data)) + '\\r\\n'));
`,
  { mode: 0o755 },
);
Object.assign(process.env, {
  PATH: bin + path.delimiter + process.env.PATH,
  WORKFLOW_DATA_DIR: path.join(temp, 'data'),
  OPEN_DEV_FLOW_REVIEW_WORKSPACE: reviews,
  OPEN_DEV_FLOW_AUTO_REVIEW_SKILL: skill,
  OPEN_DEV_FLOW_CODE_REVIEW_SKILL: skill,
});
const { server, db } = require('../../server');

const pr = {
  url: 'https://github.com/bfi-finance/example/pull/1', title: 'Example', repository: 'bfi-finance/example',
  number: 1, author: 'someone', draft: false, review: null,
};
const terminals = [
  {
    page: 'custom-steps', mount: '#custom-terminal', stop: '#custom-stop', session: '/api/custom-steps/session',
    async start(page) {
      await page.selectOption('#custom-agent', 'codex');
      await page.fill('#custom-request', 'Check the terminal');
      await page.click('#custom-start');
    },
  },
  {
    page: 'prerequisites', mount: '#setup-terminal', stop: '#setup-stop', session: '/api/prerequisites/setup/session',
    async start(page) {
      await page.selectOption('#agent', 'codex');
      await page.locator('.setup-options input').first().check();
      await page.click('#setup-start');
    },
  },
  {
    page: 'pull-requests', mount: '.review-terminal', stop: '.review-heading button', session: '/api/pull-requests/session',
    async start(page) {
      await page.selectOption('#review-agent', 'codex');
      await page.click('.review-button');
    },
    async reopen(page) {
      await page.click('[data-filter="in-progress"]');
      await page.click('.review-button');
    },
  },
];

async function check(browser, base, engine, { page: name, mount, stop, session, start, reopen }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.route(base + '/api/pull-requests', (route) => route.fulfill({ json: { login: 'me', items: [pr] } }));
    await page.route(base + '/api/prerequisites/codex', (route) => route.abort());
    if (engine === 'xterm')
      await page.addInitScript(() => localStorage.setItem('open-dev-flow-terminal-engine', 'xterm'));
    // Keep hold of the terminal, which these pages do not expose.
    await page.route(base + '/terminal-search.js', async (route) => {
      const response = await route.fetch();
      const body =
        (await response.text()) +
        `{ const install = installTerminalSearch;
           installTerminalSearch = (terminal, ...rest) => { window.testTerminal = terminal; install(terminal, ...rest); }; }`;
      await route.fulfill({ response, body });
    });
    const shows = (text, times = 1) =>
      page.waitForFunction(
        ([expected, count]) => {
          const buffer = window.testTerminal?.buffer.active;
          if (!buffer) return false;
          const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true));
          return lines.filter((line) => line?.includes(expected)).length === count;
        },
        [text, times],
      );
    const shiftEnter = async (times) => {
      await page.locator(mount + ' textarea').first().focus();
      await page.keyboard.press('Shift+Enter');
      await shows('got "\\u001b[13;2u"', times);
    };

    await page.goto(base + '/' + name + '.html');
    await start(page);
    await shows('Fixture session');
    assert.equal(await page.locator(mount + ' .' + engine).count(), 1);
    await shiftEnter(1);
    await page.keyboard.press('q');
    await shows('got "q"');

    const box = page.locator(mount + ' .terminal-search');
    if (engine === 'termen') {
      await page.keyboard.press('Control+Shift+F');
      await page.keyboard.type('fixture');
      assert.equal(await box.locator('[role="status"]').innerText(), '1/1');
      await page.keyboard.press('Escape');
      assert.equal(await box.isVisible(), false);
    } else assert.equal(await box.count(), 0);

    // The session survives a reload, and so do its screen and its keys.
    await page.reload();
    await reopen?.(page);
    await shows('Fixture session');
    await shows('got "q"');
    await shiftEnter(2);
    await page.click(stop);
    await page.waitForFunction(
      async (url) => !(Object.keys((await (await fetch(url)).json()) ?? {}).length),
      session,
    );
    assert.deepEqual(errors, []);
    console.log(name + ' terminal passed with ' + engine);
  } finally {
    await context.close();
  }
}

async function run() {
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
    for (const engine of ['termen', 'xterm'])
      await Promise.all(terminals.map((terminal) => check(browser, base, engine, terminal)));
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
  process.exit(1);
});
