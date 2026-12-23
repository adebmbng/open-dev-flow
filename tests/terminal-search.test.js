'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { installTerminalSearch } = require('../public/terminal-search');

function fixture(canSearch = true) {
  const { window } = new JSDOM('<div id="bar"><span role="status"></span></div><div id="mount"><textarea></textarea></div>');
  const { document } = window;
  const calls = [];
  const find = (name) => (query, options) => {
    calls.push([name, query, !!options?.incremental]);
    return query === 'hit' ? { index: 1, count: 3 } : undefined;
  };
  const terminal = { clearSearch: () => calls.push(['clear']), focus: () => calls.push(['focus']) };
  if (canSearch) Object.assign(terminal, { findNext: find('next'), findPrevious: find('previous') });
  installTerminalSearch(terminal, document.querySelector('#mount'), document.querySelector('#bar'));
  const press = (target, init) => {
    const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {
    window, document, calls, press,
    box: document.querySelector('.terminal-search'),
    field: document.querySelector('input'),
    typing: document.querySelector('textarea'),
  };
}

test('adds nothing to a terminal that cannot search', () => {
  const f = fixture(false);
  assert.equal(f.box, null);
  assert.equal(f.document.querySelector('button'), null);
  assert.equal(f.press(f.typing, { code: 'KeyF', metaKey: true }), false);
});

test('opens with the shortcut, but leaves Ctrl+F to programs', () => {
  const f = fixture();
  assert.equal(f.press(f.typing, { code: 'KeyF', ctrlKey: true }), false);
  assert.equal(f.box.hidden, true);
  for (const keys of [{ metaKey: true }, { ctrlKey: true, shiftKey: true }]) {
    f.box.hidden = true;
    assert.equal(f.press(f.typing, { code: 'KeyF', ...keys }), true);
    assert.equal(f.box.hidden, false);
    assert.equal(f.document.activeElement, f.field);
  }
});

test('searches while typing, steps both ways and clears on close', () => {
  const f = fixture();
  f.document.querySelector('#bar button').click();
  const status = f.box.querySelector('[role="status"]');
  f.field.value = 'hit';
  f.field.dispatchEvent(new f.window.Event('input'));
  assert.equal(status.textContent, '2/3');
  f.press(f.field, { key: 'Enter' });
  f.press(f.field, { key: 'Enter', shiftKey: true });
  f.press(f.field, { key: 'Enter', isComposing: true });
  assert.deepEqual(f.calls, [['previous', 'hit', true], ['previous', 'hit', false], ['next', 'hit', false]]);
  f.field.value = 'miss';
  f.field.dispatchEvent(new f.window.Event('input'));
  assert.equal(status.textContent, 'No matches');
  f.field.value = '';
  f.field.dispatchEvent(new f.window.Event('input'));
  assert.equal(status.textContent, '');
  let leaked = false;
  f.document.addEventListener('keydown', () => { leaked = true; });
  f.press(f.field, { key: 'Escape' });
  assert.equal(leaked, false);
  assert.equal(f.box.hidden, true);
  assert.deepEqual(f.calls.slice(-2), [['clear'], ['focus']]);
});
