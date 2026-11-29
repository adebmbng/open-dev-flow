// Touch helpers for xterm terminals: an on-screen key bar, swipe scrolling and
// sizing against the visual viewport so the soft keyboard never covers output.
const MOBILE_KEYS = [
  { id: 'esc', label: 'Esc', title: 'Escape' },
  { id: 'tab', label: 'Tab', title: 'Tab' },
  { id: 'backtab', label: '⇧Tab', title: 'Shift+Tab' },
  { id: 'ctrl', label: 'Ctrl', title: 'Ctrl modifier for the next key', toggle: true },
  { id: 'ctrl-c', label: '^C', title: 'Ctrl+C' },
  { id: 'up', label: '↑', title: 'Up' },
  { id: 'down', label: '↓', title: 'Down' },
  { id: 'left', label: '←', title: 'Left' },
  { id: 'right', label: '→', title: 'Right' },
  { id: 'enter', label: '⏎', title: 'Enter' },
  { id: 'shift-enter', label: '⇧⏎', title: 'Shift+Enter (new line)' },
  { id: 'font-down', label: 'A−', title: 'Smaller text', local: true },
  { id: 'font-up', label: 'A+', title: 'Larger text', local: true }
];
const FONT_KEY = 'open-dev-flow-terminal-font', FONT_MIN = 9, FONT_MAX = 22;

function keySequence(id, applicationCursor) {
  const arrow = letter => '\x1b' + (applicationCursor ? 'O' : '[') + letter;
  return ({
    esc: '\x1b', tab: '\t', backtab: '\x1b[Z', 'ctrl-c': '\x03', enter: '\r', 'shift-enter': '\x1b[13;2u',
    up: arrow('A'), down: arrow('B'), right: arrow('C'), left: arrow('D')
  })[id];
}

// Map a single typed character to its Ctrl form; anything else passes through.
function ctrlChar(data) {
  if (typeof data !== 'string' || data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64);
  if (data === ' ') return '\x00';
  if (data === '?') return '\x7f';
  return data;
}

function readFontSize(fallback) {
  try { const n = Number(localStorage.getItem(FONT_KEY)); if (n >= FONT_MIN && n <= FONT_MAX) return n; } catch {}
  return fallback;
}
function saveFontSize(size) { try { localStorage.setItem(FONT_KEY, String(size)); } catch {} }

// Build the key bar inside `container`. `send` writes raw data to the session;
// `onFontChange` lets the page refit after a font size change. Returns a
// `transform` to run typed input through (applies a pending Ctrl modifier).
function installMobileKeyBar({ terminal, container, send, onFontChange }) {
  const doc = container.ownerDocument;
  let ctrlArmed = false, keepFocus = false;
  const bar = doc.createElement('div');
  bar.className = 'terminal-keybar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Terminal keys');
  const buttons = {};
  for (const key of MOBILE_KEYS) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = key.label;
    b.title = key.title;
    b.setAttribute('aria-label', key.title);
    b.dataset.key = key.id;
    if (key.toggle) b.setAttribute('aria-pressed', 'false');
    buttons[key.id] = b;
    bar.appendChild(b);
  }
  const setCtrl = on => { ctrlArmed = on; buttons.ctrl.setAttribute('aria-pressed', String(on)); buttons.ctrl.classList.toggle('active', on); };
  // Keep the soft keyboard open: remember whether the terminal had focus and
  // stop the button from stealing it on desktop browsers.
  bar.addEventListener('pointerdown', e => { if (e.target.closest('button')) keepFocus = doc.activeElement === terminal.textarea; });
  bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  bar.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.key;
    if (id === 'ctrl') setCtrl(!ctrlArmed);
    else if (id === 'font-down' || id === 'font-up') {
      const size = Math.min(FONT_MAX, Math.max(FONT_MIN, (terminal.options.fontSize || 12) + (id === 'font-up' ? 1 : -1)));
      terminal.options.fontSize = size;
      saveFontSize(size);
      if (onFontChange) onFontChange(size);
    } else {
      setCtrl(false);
      send(keySequence(id, !!terminal.modes?.applicationCursorKeysMode));
    }
    if (keepFocus) terminal.focus();
    keepFocus = false;
  });
  container.appendChild(bar);
  return {
    element: bar,
    get ctrlArmed() { return ctrlArmed; },
    transform(data) { if (!ctrlArmed) return data; setCtrl(false); return ctrlChar(data); }
  };
}

// One-finger vertical swipes scroll the terminal. Normal output scrolls the
// local scrollback; full-screen agent UIs (alternate buffer) have none, so the
// swipe is replayed as wheel events and xterm forwards them to the program as
// mouse-wheel or arrow-key input.
function installTouchScroll(terminal, element) {
  let lastY = null, startX = 0, startY = 0, pending = 0, scrolling = false;
  const lineHeight = () => (element.clientHeight / (terminal.rows || 24)) || 16;
  element.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { lastY = null; return; }
    lastY = startY = e.touches[0].clientY; startX = e.touches[0].clientX; pending = 0; scrolling = false;
  }, { capture: true, passive: true });
  element.addEventListener('touchmove', e => {
    if (lastY === null || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!scrolling && Math.abs(t.clientY - startY) < 8) return;
    if (!scrolling && Math.abs(t.clientX - startX) > Math.abs(t.clientY - startY)) { lastY = null; return; }
    scrolling = true;
    e.preventDefault();
    e.stopPropagation();
    pending += lastY - t.clientY;
    lastY = t.clientY;
    const lines = Math.trunc(pending / lineHeight());
    if (!lines) return;
    pending -= lines * lineHeight();
    if (terminal.buffer.active.type === 'alternate') {
      const target = terminal.element || element;
      for (let i = 0; i < Math.abs(lines); i++) {
        target.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sign(lines), deltaMode: 1, clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
      }
    } else terminal.scrollLines(lines);
  }, { capture: true, passive: false });
  const end = () => { lastY = null; };
  element.addEventListener('touchend', end, { capture: true, passive: true });
  element.addEventListener('touchcancel', end, { capture: true, passive: true });
}

// Publish the visual viewport (the part not covered by the soft keyboard) as
// CSS variables so full-screen terminals can size to it.
function trackVisualViewport(win, onChange) {
  const vv = win.visualViewport, root = win.document.documentElement;
  const update = () => {
    root.style.setProperty('--vv-height', (vv ? vv.height : win.innerHeight) + 'px');
    root.style.setProperty('--vv-top', (vv ? vv.offsetTop : 0) + 'px');
    if (onChange) onChange();
  };
  update();
  (vv || win).addEventListener('resize', update);
  if (vv) vv.addEventListener('scroll', update);
  return update;
}

if (typeof module !== 'undefined') module.exports = { MOBILE_KEYS, keySequence, ctrlChar, readFontSize, installMobileKeyBar, installTouchScroll, trackVisualViewport };
