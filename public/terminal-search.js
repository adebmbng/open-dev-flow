// Add a search box to a terminal. Only termen can search; with xterm.js the
// page has no button and the browser's own find keeps its shortcut.
function installTerminalSearch(terminal, mount, toolbar) {
  if (!terminal.findNext) return;
  const doc = mount.ownerDocument;
  const button = (text, label) => {
    const node = doc.createElement('button');
    node.type = 'button';
    node.className = 'secondary';
    node.textContent = text;
    if (label) node.title = node.ariaLabel = label;
    return node;
  };
  const box = doc.createElement('div');
  box.className = 'terminal-search';
  box.setAttribute('role', 'search');
  box.hidden = true;
  const field = doc.createElement('input');
  field.placeholder = 'Find';
  field.setAttribute('aria-label', 'Find in terminal');
  field.autocomplete = 'off';
  field.spellcheck = false;
  const count = doc.createElement('span');
  count.setAttribute('role', 'status');
  const previous = button('↑', 'Previous match (Enter)');
  const next = button('↓', 'Next match (Shift+Enter)');
  const close = button('×', 'Close search (Escape)');
  box.append(field, count, previous, next, close);
  mount.append(box);
  const find = button('Find');
  toolbar.querySelector('[role="status"]').before(find);

  // The newest output is at the bottom, so searching goes upwards first.
  const search = (direction, options) => {
    const result = terminal[direction](field.value, options);
    count.textContent = result ? `${result.index + 1}/${result.count}` : field.value && 'No matches';
  };
  const open = () => {
    box.hidden = false;
    field.focus();
    field.select();
    if (field.value) search('findPrevious', { incremental: true });
  };
  const hide = () => {
    box.hidden = true;
    terminal.clearSearch();
    terminal.focus();
  };
  find.onclick = open;
  close.onclick = hide;
  previous.onclick = () => search('findPrevious');
  next.onclick = () => search('findNext');
  field.oninput = () => search('findPrevious', { incremental: true });
  box.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      // Do not also leave the expanded terminal.
      event.stopPropagation();
      hide();
    } else if (event.key === 'Enter' && event.target === field) {
      event.preventDefault();
      search(event.shiftKey ? 'findNext' : 'findPrevious');
    }
  });
  // Runs before the terminal sees the key. Ctrl+F alone belongs to programs.
  mount.addEventListener('keydown', event => {
    if (event.code !== 'KeyF' || event.altKey) return;
    if (!(event.metaKey && !event.ctrlKey && !event.shiftKey) && !(event.ctrlKey && event.shiftKey && !event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  }, true);
}

if (typeof module !== 'undefined') module.exports = { installTerminalSearch };
