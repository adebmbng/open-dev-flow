// Pick the terminal emulator before any page code creates one. termen mirrors
// the xterm.js API used here, so the rest of the app does not need to know.
// It is the default; xterm.js stays available as a choice and as the fallback.
// Load this after both libraries.
(() => {
  const key = 'open-dev-flow-terminal-engine';
  let preference;
  try {
    preference = localStorage.getItem(key);
  } catch {}
  let engine = 'xterm';
  if (preference !== 'xterm') {
    try {
      // Fails here, rather than on first use, if WebAssembly is unavailable.
      new Termen.HeadlessTerminal().dispose();
      // Agents ask for the kitty keyboard protocol to tell apart keys such as
      // Escape and Alt, or Enter and Ctrl+Enter.
      window.Terminal = class extends Termen.Terminal {
        constructor(options) {
          super({ kittyKeyboard: true, ...options });
        }
      };
      window.FitAddon = { FitAddon: Termen.FitAddon };
      engine = 'termen';
    } catch (error) {
      console.warn('termen could not start, using xterm.js instead.', error);
    }
  }
  document.documentElement.dataset.terminalEngine = engine;
  const select = document.querySelector('#terminal-engine');
  if (!select) return;
  select.value = engine;
  select.onchange = () => {
    try {
      localStorage.setItem(key, select.value);
    } catch {}
    // Sessions run on the server and reconnect after the reload.
    location.reload();
  };
})();
