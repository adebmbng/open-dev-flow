'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { installTerminalClipboard } = require('../public/terminal-clipboard');

function fixture(clipboard) {
  const { window } = new JSDOM('<div id="terminal"></div>');
  const { document } = window;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new window.Event('close'));
  };
  Object.defineProperty(window.navigator, 'clipboard', { value: clipboard });
  let connection = {};
  const pasted = [];
  installTerminalClipboard({
    getSelection: () => 'selected output',
    paste: text => pasted.push(text),
    focus() {},
  }, document.querySelector('#terminal'), () => connection);
  const [copy, paste, close, insert] = document.querySelectorAll('button');
  return { window, document, copy, paste, close, insert, pasted, switchConnection() { connection = {}; } };
}

test('copies the selection and passes multiline clipboard text to xterm', async () => {
  const copied = [];
  const f = fixture({ writeText: async text => copied.push(text), readText: async () => 'first\nsecond\n' });
  try {
    await f.copy.onclick();
    await f.paste.onclick();
    assert.deepEqual(copied, ['selected output']);
    assert.deepEqual(f.pasted, ['first\nsecond\n']);
  } finally {
    f.window.close();
  }
});

test('uses a manual text field when clipboard access is unavailable', async () => {
  const f = fixture();
  try {
    const dialog = f.document.querySelector('dialog');
    const field = dialog.querySelector('textarea');
    await f.copy.onclick();
    assert.equal(dialog.open, true);
    assert.equal(field.readOnly, true);
    assert.equal(field.value, 'selected output');
    f.close.click();
    assert.equal(field.value, '');
    await f.paste.onclick();
    assert.equal(field.readOnly, false);
    field.value = 'manual paste';
    f.insert.click();
    assert.deepEqual(f.pasted, ['manual paste']);
    assert.equal(field.value, '');
  } finally {
    f.window.close();
  }
});

test('discards clipboard text if the session changes while reading it', async () => {
  let release;
  const f = fixture({ readText: () => new Promise(resolve => { release = resolve; }) });
  try {
    const pending = f.paste.onclick();
    f.switchConnection();
    release('text for the previous session');
    await pending;
    assert.deepEqual(f.pasted, []);
    assert.match(f.document.querySelector('[role="status"]').textContent, /session changed/);
  } finally {
    f.window.close();
  }
});
