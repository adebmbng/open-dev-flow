'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const script = fs.readFileSync(path.join(__dirname, '../public/terminal-engine.js'), 'utf8');
function load(preference, HeadlessTerminal) {
  const { window } = new JSDOM(
    '<select id="terminal-engine"><option value="xterm"></option><option value="termen"></option></select>',
    { url: 'http://localhost/', runScripts: 'outside-only' },
  );
  window.console.warn = () => {};
  window.Terminal = class {
    engine = 'xterm';
  };
  class Terminal {
    engine = 'termen';
    constructor(options) {
      this.options = options;
    }
  }
  window.Termen = { Terminal, FitAddon: 'fit', HeadlessTerminal };
  if (preference) window.localStorage.setItem('open-dev-flow-terminal-engine', preference);
  window.eval(script);
  const terminal = new window.Terminal({ fontSize: 12 });
  if (terminal.engine === 'termen') assert.deepEqual({ ...terminal.options }, { kittyKeyboard: true, fontSize: 12 });
  return [terminal.engine, window.document.querySelector('select').value];
}
class Works {
  dispose() {}
}
class Fails {
  constructor() {
    throw Error('no WebAssembly');
  }
}

test('uses termen unless xterm.js is chosen', () => {
  assert.deepEqual(load(undefined, Works), ['termen', 'termen']);
  assert.deepEqual(load('xterm', Works), ['xterm', 'xterm']);
  assert.deepEqual(load('termen', Works), ['termen', 'termen']);
});
test('falls back to xterm.js when termen cannot start', () => {
  assert.deepEqual(load(undefined, Fails), ['xterm', 'xterm']);
  assert.deepEqual(load('termen', Fails), ['xterm', 'xterm']);
});
