async function renderArtifact() {
  const revision = ++previewRevision,
    container = $('#artifact-preview'),
    content = $('#artifact-content').value;
  container.innerHTML = content.trim()
    ? DOMPurify.sanitize(marked.parse(content))
    : '<p class="empty-artifact">No saved content yet. Generate an artifact from the session or write one in Markdown.</p>';
  const diagrams = [...container.querySelectorAll('pre > code.language-mermaid')];
  for (let i = 0; i < diagrams.length; i++) {
    const code = diagrams[i];
    try {
      const result = await mermaid.render(`diagram-${revision}-${i}`, code.textContent);
      if (revision !== previewRevision) return;
      const div = document.createElement('div');
      div.className = 'diagram';
      div.innerHTML = DOMPurify.sanitize(result.svg, { USE_PROFILES: { svg: true, svgFilters: true } });
      code.parentElement.replaceWith(div);
    } catch {
      if (revision !== previewRevision) return;
      code.parentElement.insertAdjacentText('beforebegin', 'Diagram could not be rendered. Source follows.');
    }
  }
}
function artifactMode(edit) {
  $('#comparison').hidden = true;
  $('#artifact-content').hidden = !edit;
  $('#artifact-preview').hidden = edit;
  $('#read-artifact').classList.toggle('active', !edit);
  $('#edit-artifact').classList.toggle('active', edit);
  if (!edit) renderArtifact();
}

const drafts = new Map();
let artifactRequest = 0;
let artifactVersions = [];
let editorKey;
function readDraft(key) {
  if (drafts.has(key)) return drafts.get(key);
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function storeDraft(key, value) {
  drafts.set(key, value);
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    toast('Browser storage unavailable. Keep this tab open until you save.');
  }
}
function updateDraftNotice() {
  const draft = readDraft(editorKey);
  $('#draft-notice').hidden = draft === null;
  $('#draft-notice span').textContent =
    $('#versions').selectedIndex > 0 ? 'Draft retained on the latest version.' : 'Unsaved draft in this tab.';
}
function showVersion() {
  const index = $('#versions').selectedIndex;
  const editor = $('#artifact-content');
  editor.defaultValue = artifactVersions[index]?.content || '';
  const draft = index === 0 ? readDraft(editorKey) : null;
  editor.value = draft ?? editor.defaultValue;
  $('#save-artifact').disabled = index > 0 && readDraft(editorKey) !== null;
  editor.readOnly = $('#save-artifact').disabled;
  updateDraftNotice();
  artifactMode(draft !== null || !editor.hidden);
}
async function loadArtifact({ preserveDraft = false } = {}) {
  const kind = $('#artifact-kind').value,
    id = change.id;
  const request = ++artifactRequest;
  const key = 'flow-draft:' + id + ':' + kind;
  const editor = $('#artifact-content');
  if (key !== editorKey) {
    editorKey = null;
    editor.value = editor.defaultValue = '';
    $('#artifact-preview').replaceChildren();
    $('#comparison').hidden = $('#draft-notice').hidden = true;
    $('#versions').replaceChildren();
    $('#save-artifact').disabled = editor.readOnly = $('#compare-artifact').disabled = true;
  }
  rememberView();
  try {
    const versions = await api('/api/changes/' + id + '/artifacts/' + kind + '/versions');
    if (request !== artifactRequest || id !== change?.id || kind !== $('#artifact-kind').value) return;
    if (preserveDraft && editorKey === key && (readDraft(key) !== null || $('#versions').selectedIndex > 0))
      return;
    editorKey = key;
    artifactVersions = versions;
    $('#versions').replaceChildren(
      ...(versions.length
        ? versions.map(
            (v) =>
              new Option('Version ' + v.version + ' · ' + new Date(v.created).toLocaleString(), v.version),
          )
        : [new Option('No saved versions', '')]),
    );
    $('#compare-artifact').disabled = versions.length < 2;
    showVersion();
  } catch (error) {
    toast(error.message);
  }
}
function compareVersions() {
  const current = artifactVersions[$('#versions').selectedIndex];
  const base = artifactVersions[$('#compare-base').value];
  if (!base || !current) return;
  const output = $('#changes-preview');
  const parts = Diff.diffLines(base.content, current.content, { timeout: 250, maxEditLength: 3000 });
  output.replaceChildren();
  if (!parts) {
    output.textContent = 'Versions are too large to compare here.';
    return;
  }
  for (const part of parts) {
    const line = document.createElement(part.added ? 'ins' : part.removed ? 'del' : 'span');
    line.textContent = part.value;
    output.append(line);
  }
}
function bindArtifacts() {
  $('#artifact-kind').onchange = () => loadArtifact();
  $('#versions').onchange = showVersion;
  $('#artifact-content').oninput = (e) => {
    if (!editorKey) return;
    const editor = e.target;
    storeDraft(editorKey, editor.value === editor.defaultValue ? null : editor.value);
    updateDraftNotice();
  };
  $('#discard-draft').onclick = () => {
    if (!editorKey || !confirm('Discard the unsaved draft for this artifact?')) return;
    storeDraft(editorKey, null);
    showVersion();
  };
  $('#compare-artifact').onclick = () => {
    const index = $('#versions').selectedIndex;
    const options = artifactVersions
      .map((v, i) => new Option('Version ' + v.version, i))
      .filter((o) => Number(o.value) !== index);
    $('#compare-base').replaceChildren(...options);
    $('#compare-base').value = String(index + 1 < artifactVersions.length ? index + 1 : index - 1);
    artifactMode(false);
    $('#artifact-preview').hidden = true;
    $('#comparison').hidden = false;
    compareVersions();
  };
  $('#compare-base').onchange = compareVersions;
  $('#save-artifact').onclick = safe(async () => {
    const id = change.id,
      kind = $('#artifact-kind').value,
      key = editorKey,
      content = $('#artifact-content').value;
    if (key !== 'flow-draft:' + id + ':' + kind) return;
    await api('/api/changes/' + id + '/artifacts/' + kind, { method: 'PUT', body: { content } });
    if (readDraft(key) === content) storeDraft(key, null);
    if (change?.id === id) await openChange(id);
    toast('Artifact saved');
  });
}
