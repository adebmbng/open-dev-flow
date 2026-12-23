// Keep native copy/paste events in xterm. The toolbar also works on touch
// screens and offers a text field when the browser blocks clipboard access.
function installTerminalClipboard(terminal, mount, getConnection) {
  const doc = mount.ownerDocument;
  const clipboard = doc.defaultView.navigator.clipboard;
  const create = (tag, text) => {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const button = text => {
    const node = create('button', text);
    node.type = 'button';
    node.className = 'secondary';
    return node;
  };
  const bar = create('div');
  bar.className = 'terminal-clipboard';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Terminal clipboard');
  const copy = button('Copy selection');
  const paste = button('Paste');
  const status = create('span');
  status.setAttribute('role', 'status');

  const dialog = create('dialog');
  dialog.setAttribute('aria-label', 'Terminal clipboard');
  const label = create('label');
  const instructions = create('span');
  const field = create('textarea');
  field.rows = 5;
  field.spellcheck = false;
  label.append(instructions, field);
  const actions = create('div');
  actions.className = 'actions';
  const cancel = button('Close');
  const insert = button('Paste into terminal');
  actions.append(cancel, insert);
  dialog.append(label, actions);
  bar.append(copy, paste, status, dialog);
  mount.before(bar);

  let pendingConnection;
  function fallback(text, connection) {
    pendingConnection = connection;
    instructions.textContent = connection ? 'Paste text here using your device’s clipboard controls.' : 'Copy the selected text using your device’s clipboard controls.';
    field.value = text;
    field.readOnly = !connection;
    insert.hidden = !connection;
    dialog.showModal();
    field.focus();
    if (!connection) field.select();
  }
  function pasteText(text, connection) {
    if (getConnection() !== connection) {
      status.textContent = 'The terminal session changed. Try pasting again.';
      return;
    }
    if (!text) {
      status.textContent = 'No text to paste.';
      return;
    }
    terminal.paste(text);
    terminal.focus();
    status.textContent = 'Pasted into terminal.';
  }

  cancel.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    field.value = '';
    pendingConnection = undefined;
  });
  insert.onclick = () => {
    const text = field.value;
    const connection = pendingConnection;
    dialog.close();
    if (connection) pasteText(text, connection);
  };
  copy.onclick = async () => {
    const text = terminal.getSelection();
    if (!text) {
      status.textContent = 'Select terminal text to copy.';
      return;
    }
    try {
      await clipboard.writeText(text);
      status.textContent = 'Copied selection.';
    } catch {
      status.textContent = '';
      fallback(text);
    }
  };
  paste.onclick = async () => {
    const connection = getConnection();
    if (!connection) {
      status.textContent = 'Connect to a terminal session to paste.';
      return;
    }
    let text;
    try {
      text = await clipboard.readText();
    } catch {
      if (getConnection() === connection) fallback('', connection);
      else status.textContent = 'The terminal session changed. Try pasting again.';
      return;
    }
    pasteText(text, connection);
  };
  return bar;
}

if (typeof module !== 'undefined') module.exports = { installTerminalClipboard };
