const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
let boot,
  change = null,
  stage = 'discovery',
  selected = [],
  term,
  socket,
  fit,
  attached = null,
  previewRevision = 0,
  shellTerm,
  shellFit,
  shellSocket,
  shellId = null,
  shellChange = null,
  reviewLinksEdited = false,
  activeCapture = null,
  changeLoadId = 0;
// Mermaid's HTML labels use foreignObject, which the SVG sanitizer removes.
// Render labels as SVG text and prevent diagram directives from re-enabling HTML labels.
mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  htmlLabels: false,
  secure: [...mermaid.mermaidAPI.defaultConfig.secure, 'htmlLabels'],
});
const agentThemes = {
  workspace: { background: '#161b22', foreground: '#d1d9e0' },
  midnight: {
    background: '#161b2a',
    foreground: '#e3e8f4',
    cursor: '#9fd9ee',
    selectionBackground: '#415579',
    black: '#202838',
    red: '#f38a91',
    green: '#9bcc9c',
    yellow: '#e8ca84',
    blue: '#8cb6ed',
    magenta: '#c3a5e8',
    cyan: '#8fd2d2',
    white: '#dce4f2',
    brightBlack: '#8590a4',
    brightRed: '#ffa4a8',
    brightGreen: '#b3e3b2',
    brightYellow: '#f5dfa0',
    brightBlue: '#aecfff',
    brightMagenta: '#ddbeff',
    brightCyan: '#b2e9e8',
    brightWhite: '#ffffff',
  },
  original: { background: '#000000', foreground: '#ffffff' },
};
function setAgentTheme(name) {
  const key = Object.hasOwn(agentThemes, name) ? name : 'workspace',
    theme = agentThemes[key];
  $('#terminal-theme').value = key;
  $('#agent-terminal-panel').style.setProperty('--agent-terminal-bg', theme.background);
  if (term) term.options.theme = theme;
  try {
    localStorage.setItem('open-dev-flow-agent-theme', key);
  } catch {}
}
function savedAgentTheme() {
  try {
    return localStorage.getItem('open-dev-flow-agent-theme') || 'workspace';
  } catch {
    return 'workspace';
  }
}

const escapeHtml = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
async function api(url, options = {}) {
  const r = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-workflow-token': boot?.token || '',
      ...(options.headers || {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const body = await r.json();
  if (!r.ok) throw Error(body.error || 'Request failed');
  return body;
}
function toast(s) {
  const t = $('#toast');
  t.textContent = s;
  t.style.display = 'block';
  clearTimeout(t.timer);
  t.timer = setTimeout(() => (t.style.display = 'none'), 4500);
}
function safe(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (e) {
      toast(e.message);
    }
  };
}
let overviewRows = [],
  agentOverview = { sessions: [] },
  overviewLoaded = false,
  overviewBusy = false;
const notificationPreference = 'open-dev-flow-notifications';
let notificationTimer = null,
  notificationCursor = null,
  notificationEpoch = null,
  notificationPolling = false;
function notificationEnabled() {
  try {
    return localStorage.getItem(notificationPreference) === 'enabled';
  } catch {
    return false;
  }
}
function updateNotificationButton() {
  const button = $('#notifications-toggle');
  if (!('Notification' in window)) {
    button.disabled = true;
    button.textContent = 'Notifications unavailable';
    return;
  }
  if (Notification.permission === 'denied') {
    button.textContent = 'Notifications blocked';
    return;
  }
  button.textContent =
    notificationEnabled() && Notification.permission === 'granted'
      ? 'Disable notifications'
      : 'Enable notifications';
}
function stopNotifications() {
  if (notificationTimer) clearInterval(notificationTimer);
  notificationTimer = null;
  notificationCursor = null;
  notificationEpoch = null;
}
async function pollAgentEvents() {
  if (notificationPolling) return;
  notificationPolling = true;
  try {
    const suffix = notificationCursor === null ? '' : '?after=' + encodeURIComponent(notificationCursor);
    const data = await api('/api/agent-events' + suffix);
    if (
      notificationCursor !== null &&
      data.epoch === notificationEpoch &&
      notificationEnabled() &&
      Notification.permission === 'granted'
    ) {
      for (const event of data.events) {
        const stageName = boot.stages.find((s) => s.id === event.stage)?.title || event.stage;
        const message =
          event.type === 'artifacts-ready'
            ? stageName + ': shared artifacts are ready.'
            : event.type === 'agent-attention'
              ? stageName + ': agent may need your attention.'
              : event.type === 'agent-ready'
                ? stageName + ': agent is ready for input.'
                : stageName +
                  (event.code === 0
                    ? ': agent session ended.'
                    : ': agent session failed (exit ' + event.code + ').');
        const n = new Notification(event.title, {
          body: message,
          tag: 'workflow-' + event.type + '-' + event.sessionId,
        });
        n.onclick = () => {
          window.focus();
          n.close();
          if (event.changeId)
            safe(async () => {
              await openChange(event.changeId);
              if (change?.id !== event.changeId) return;
              const session = change.sessions.find((s) => s.id === event.sessionId);
              if (!session) return;
              selectSessionStage(session);
              if (session.status === 'running') {
                switchTab('handoff');
                if (attached !== session.id || !socket || socket.readyState >= 2) attach(session.id);
              } else switchTab('history');
            })();
        };
      }
    }
    notificationCursor = data.cursor;
    notificationEpoch = data.epoch;
  } catch {
  } finally {
    notificationPolling = false;
  }
}
function startNotifications() {
  stopNotifications();
  pollAgentEvents();
  notificationTimer = setInterval(pollAgentEvents, 5000);
}
$('#notifications-toggle').onclick = async () => {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'denied') {
    toast('Notifications are blocked. Enable them in your browser settings.');
    return;
  }
  if (notificationEnabled() && Notification.permission === 'granted') {
    try {
      localStorage.removeItem(notificationPreference);
    } catch {}
    stopNotifications();
    updateNotificationButton();
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      updateNotificationButton();
      return;
    }
    localStorage.setItem(notificationPreference, 'enabled');
    updateNotificationButton();
    startNotifications();
  } catch {
    toast('Could not enable browser notifications.');
  }
};
function approvalGated(id) {
  return (
    boot.approvalGatedStages || [
      'baseline-api',
      'baseline-ui',
      'implementation',
      'implementation-review',
      'new-automation',
    ]
  ).includes(id);
}
function currentStage() {
  return boot.stages.find((s) => s.id === stage);
}
function initiativeStages() {
  return (change?.workflow || boot.stages.map((s) => s.id))
    .map((id) => boot.stages.find((s) => s.id === id))
    .filter(Boolean);
}
function reviewUrls() {
  return stage === 'implementation-review'
    ? $('#review-pr-urls')
        .value.split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
    : undefined;
}
function selectedValues() {
  return $$('#selection input:checked').map((e) => e.value);
}
function activityLabel(value) {
  return (
    {
      attention: 'Needs attention',
      ready: 'Ready for input',
      working: 'Working',
      unknown: 'Running · state unknown',
    }[value] || 'Running · state unknown'
  );
}
const searchInitiatives = $('#initiative-search');
const activityFilter = $('#initiative-filter');
searchInitiatives.oninput = activityFilter.onchange = renderChangeList;
for (const [value, label] of Object.entries({
  input: 'Attention',
  active: 'Running',
  blocked: 'Blocked',
  completed: 'Complete',
})) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.value = value;
  button.append(document.createElement('strong'), ' ' + label);
  button.onclick = () => {
    activityFilter.value = activityFilter.value === value ? 'all' : value;
    renderChangeList();
  };
  $('#overview-counts').append(button);
}
$('#archive').onclick = safe(async () => {
  const { id, archived } = change;
  await api('/api/changes/' + id + '/archive', { method: 'PUT', body: { archived: !archived } });
  await loadChanges();
  if (change?.id !== id) return;
  clearInitiativeFilters();
  const next = archived ? id : overviewRows.find((row) => !row.archived)?.id;
  if (next) await openChange(next);
  else {
    detachAgent();
    change = null;
    $('#content').hidden = true;
    $('#empty').hidden = false;
    document.title = 'Workspace · open-dev-flow';
    activityFilter.value = 'archived';
    showInitiatives(true);
    renderChangeList();
  }
});
function clearInitiativeFilters() {
  searchInitiatives.value = '';
  activityFilter.value = 'all';
}
$('#reset-filters').onclick = () => {
  clearInitiativeFilters();
  renderChangeList();
  searchInitiatives.focus();
};

const actionsToggle = $('#initiative-actions-toggle');
actionsToggle.onclick = () => {
  actionsToggle.setAttribute('aria-expanded', String(actionsToggle.getAttribute('aria-expanded') !== 'true'));
};
const switcher = $('#initiative-switcher');
function showInitiatives(expanded) {
  switcher.setAttribute('aria-expanded', String(expanded));
  switcher.textContent = expanded ? 'Back to workspace' : 'All initiatives';
  if (!expanded) {
    clearInitiativeFilters();
    if (change?.archived) activityFilter.value = 'archived';
    renderChangeList();
  }
}
switcher.onclick = () => showInitiatives(switcher.getAttribute('aria-expanded') !== 'true');
function returnToWorkspace(target) {
  if (!switcher.offsetWidth) return;
  showInitiatives(false);
  target.scrollIntoView({ block: 'start' });
}

function renderChangeList() {
  const focused = document.activeElement?.dataset;

  const byChange = Map.groupBy(agentOverview.sessions, (session) => session.change_id);
  const query = searchInitiatives.value.trim().toLowerCase();
  const filter = activityFilter.value;
  const filtered = Boolean(query || filter !== 'all');
  const current = overviewRows.filter((c) => !c.archived);
  const attention = (c) =>
    c.waiting || byChange.get(c.id)?.some((s) => ['attention', 'ready'].includes(s.activity));
  const categories = {
    input: attention,
    active: (c) => byChange.has(c.id),
    blocked: (c) => c.blocked,
    completed: (c) => c.total > 0 && c.done === c.total,
  };
  for (const button of $$('#overview-counts button')) {
    button.querySelector('strong').textContent = current.filter(categories[button.value]).length;
    button.setAttribute('aria-pressed', String(filter === button.value));
  }
  const rows = overviewRows.filter((c) => {
    if (Boolean(c.archived) !== (filter === 'archived')) return false;
    if (query && ![c.title, c.description, c.jira_url].some((value) => value?.toLowerCase().includes(query)))
      return false;
    return categories[filter] ? Boolean(categories[filter](c)) : true;
  });
  switcher.hidden = !overviewRows.length;
  $('#initiative-filters').hidden = !overviewRows.length;
  $('#reset-filters').hidden = !filtered;
  $('#initiative-results').textContent = !filtered
    ? ''
    : rows.length
      ? rows.length + ' of ' + (filter === 'archived' ? overviewRows.length - current.length : current.length)
      : 'No matching initiatives';
  $('#changes').innerHTML = rows
    .map((c) => {
      const active = byChange.get(c.id) || [];
      active.sort(byActivity);
      const highest = active[0];
      return `<div class="initiative-list-item"><button data-change="${escapeHtml(c.id)}" class="${change?.id === c.id ? 'selected' : ''}" aria-current="${change?.id === c.id ? 'true' : 'false'}">${escapeHtml(c.title)}${c.total ? `<span class="initiative-activity">${c.done}/${c.total} steps${c.blocked ? ' · Blocked' : c.waiting ? ' · Awaiting engineer' : c.done === c.total ? ' · Complete' : ''}</span>` : ''}${highest ? `<span class="initiative-activity ${escapeHtml(highest.activity)}">${active.length} active · ${escapeHtml(activityLabel(highest.activity))}</span>` : ''}</button>${active.length ? `<div class="initiative-agents">${active.map((s) => `<button type="button" data-overview-session="${escapeHtml(s.id)}" data-overview-change="${escapeHtml(c.id)}" data-overview-stage="${escapeHtml(s.stage)}"><span>${escapeHtml(s.stage === 'initiative-engineer' ? 'Engineer agent' : boot.stages.find((x) => x.id === s.stage)?.title || s.stage)} · ${escapeHtml(s.provider)}</span><small class="activity-${escapeHtml(s.activity)}">${escapeHtml(activityLabel(s.activity))}</small></button>`).join('')}</div>` : ''}</div>`;
    })
    .join('');
  $$('[data-change]').forEach((button) => {
    button.onclick = safe(async () => {
      await openChange(button.dataset.change);
      if (change?.id === button.dataset.change) returnToWorkspace($('#content'));
    });
  });
  $$('[data-overview-session]').forEach(
    (b) =>
      (b.onclick = safe(async () => {
        const id = b.dataset.overviewChange,
          sessionId = b.dataset.overviewSession,
          sessionStage = b.dataset.overviewStage;
        await openChange(id);
        if (change?.id !== id) return;
        const session = change.sessions.find(
          (s) => s.id === sessionId && s.status === 'running' && s.stage === sessionStage,
        );
        if (!session) {
          toast('This session is no longer running.');
          await refreshAgentOverview();
          return;
        }
        selectSessionStage(session);
        switchTab('handoff');
        if (attached !== session.id || socket?.readyState >= 2) attach(session.id);
        returnToWorkspace($('#agent-terminal-panel'));
      })),
  );
  if (focused?.change || focused?.overviewSession)
    $$('#changes button')
      .find((button) =>
        focused.change
          ? button.dataset.change === focused.change
          : button.dataset.overviewSession === focused.overviewSession,
      )
      ?.focus({ preventScroll: true });
}
async function refreshWorkflowDefinitions() {
  const latest = await api('/api/bootstrap');
  for (const key of ['stages', 'kinds', 'approvalGatedStages']) boot[key] = latest[key] ?? boot[key];
}
async function loadChanges() {
  overviewRows = await api('/api/changes');
  renderChangeList();
}
async function refreshAgentOverview() {
  if (overviewBusy) return;
  overviewBusy = true;
  try {
    const result = await api('/api/agent-status');
    const changed = !overviewLoaded || JSON.stringify(agentOverview) !== JSON.stringify(result);
    agentOverview = result;
    overviewLoaded = true;
    if (changed) {
      renderChangeList();
      if (change) {
        updateStepProgress();
        renderActiveSessions();
      }
    }
  } catch {
  } finally {
    overviewBusy = false;
  }
}
function startAgentOverview() {
  const tick = async () => {
    await refreshAgentOverview();
    setTimeout(tick, 5000);
  };
  tick();
}

function rememberedView(id) {
  try {
    return JSON.parse(sessionStorage.getItem('flow-view:' + id)) || {};
  } catch {
    return {};
  }
}
function rememberView() {
  if (!change) return;
  try {
    sessionStorage.setItem(
      'flow-view:' + change.id,
      JSON.stringify({
        stage,
        tab: $('.tabs .active')?.dataset.tab,
        kind: $('#artifact-kind').value,
        attached,
      }),
    );
  } catch {}
}
async function openChange(id) {
  const switching = change?.id !== id;
  const view = rememberedView(id);
  const requestId = ++changeLoadId;
  if (switching) {
    actionsToggle.setAttribute('aria-expanded', 'false');
    detachAgent();
    if ($('#automation-provider')) $('#automation-provider').value = '';
    $('#deployment-request').value = '';
    reviewLinksEdited = false;
    $('#review-pr-urls').value = '';
  }
  const loaded = await api(`/api/changes/${id}`);
  if (requestId !== changeLoadId) return;
  if (!overviewRows.some((row) => row.id === id)) clearInitiativeFilters();
  change = loaded;
  $('#archive').textContent = change.archived ? 'Restore' : 'Archive';
  document.title = change.title + ' · open-dev-flow';
  try {
    localStorage.setItem('open-dev-flow-last-initiative', id);
  } catch {}
  change.workflow = change.workflow || boot.stages.map((s) => s.id);
  if (switching || !change.workflow.includes(stage)) {
    stage = change.workflow.includes(view.stage) ? view.stage : change.workflow[0];
    selected = currentStage().artifacts.slice();
  }
  $('#empty').hidden = true;
  $('#content').hidden = false;
  $('#title').textContent = change.title;
  $('#description').textContent = change.description;
  $('#delegation-note').textContent = change.handoff_note ? 'Handoff note: ' + change.handoff_note : '';
  const refs = $('#initiative-references');
  refs.replaceChildren();
  for (const [label, url] of [
    ['Jira', change.jira_url],
    ['PRD', change.prd_url],
  ])
    if (url) {
      const a = document.createElement('a');
      a.href = url;
      a.textContent = label;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      refs.append(a, document.createTextNode('  '));
    }
  for (const subtask of change.jiraSubtasks || []) {
    const stepTitle = boot.stages.find((item) => item.id === subtask.stage)?.title || subtask.stage;
    const item = document.createElement('div');
    if (subtask.issue_key) {
      const link = document.createElement('a');
      link.href = new URL('/browse/' + encodeURIComponent(subtask.issue_key), change.jira_url);
      link.textContent = stepTitle + ' (' + subtask.issue_key + ')';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
    } else {
      item.textContent = stepTitle + ' (Jira subtask pending)';
    }
    if (subtask.error) item.append(' · ' + subtask.error);
    else if (subtask.issue_key && subtask.desired !== subtask.synced) item.append(' · Jira status update pending');
    refs.append(item);
  }
  await loadChanges();
  await refreshAgentOverview();
  if (requestId !== changeLoadId) return;
  render();
  if (switching) {
    switchTab(['handoff', 'artifacts', 'history', 'shell'].includes(view.tab) ? view.tab : 'handoff');
    const prior = change.sessions.find(
      (x) => x.id === view.attached && (x.stage === stage || x.stage === 'initiative-engineer'),
    );
    if (
      prior?.status === 'running' &&
      (!overviewLoaded || agentOverview.sessions.some((x) => x.id === prior.id))
    )
      attach(prior.id);
    else if (prior?.status === 'interrupted')
      toast('Session interrupted. Open History to view the log or resume if supported.');
  }
  updateCapture();
  await showOverlaps();
  await loadShell();
}
async function showOverlaps() {
  if (!change) return;
  const id = change.id;
  const overlaps = await api(`/api/changes/${id}/overlaps`);
  if (change?.id !== id) return;
  $('#overlap-note').textContent = overlaps.length
    ? 'Shared checkout in use: ' +
      overlaps.map((x) => `${x.title} (${x.stage}; ${x.shared.map((r) => r.path).join(', ')})`).join('; ') +
      '. Concurrent agents may change the same files.'
    : '';
}
function workflowArtifacts() {
  return boot.kinds.filter((k) =>
    change.workflow.includes(k === 'plan' || k === 'test-data' ? 'planning' : k),
  );
}
function workflowRoles(workflow = change.workflow) {
  const selectedStages = boot.stages.filter((s) => workflow.includes(s.id));
  const roles = new Set(selectedStages.map((s) => s.role).filter(Boolean));
  if (workflow.includes('new-automation')) {
    roles.add('api');
    roles.add('ui');
  }
  return boot.roles.filter((role) => roles.has(role));
}
function render() {
  const s = currentStage();
  renderAutomation();
  renderWorkflowStages();
  $('#stage-number').textContent = initiativeStages().indexOf(s) + 1;
  $('#stage-title').textContent = s.title;
  $('#stage-description').textContent =
    s.description + (s.optional ? ' This stage is optional; you can mark it skipped.' : '');
  $('#skip-option').hidden = !s.optional;
  $('#skip-option').disabled = !s.optional;
  $('#automation-scope').hidden = s.id !== 'new-automation';
  $('#deployment-scope').hidden = s.id !== 'deployment';
  $('#review-pr-scope').hidden = s.id !== 'implementation-review';
  if (s.id === 'implementation-review' && !reviewLinksEdited)
    $('#review-pr-urls').value = (change.suggestedReviewPrUrls || []).join('\n');
  $('#status').value = stepStatus(stage);
  $('#selection').innerHTML = workflowArtifacts()
    .map((k) => {
      const a = change.artifacts.find((x) => x.kind === k);
      return `<label><input type="checkbox" value="${k}" ${selected.includes(k) || (stage === 'deployment' && k === stage) ? 'checked' : ''} ${!a || (stage === 'deployment' && k === stage) ? 'disabled' : ''}> ${escapeHtml(k)} ${a ? `v${a.version}` : '(not saved)'}</label>`;
    })
    .join('');
  $('#debug-note').hidden = s.id !== 'debug-issue';
  $('#codacy-note').hidden = s.id !== 'codacy-issues';
  $('#approval-note').textContent =
    approvalGated(s.id) && !change.approval?.valid
      ? 'The saved plan and test-data table need current approval before this stage can start.'
      : '';
  $('#repo-summary').innerHTML = workflowRoles()
    .map(
      (r) =>
        `<div class="repo-row"><strong>${escapeHtml(r)}</strong>${escapeHtml(change.repos.find((x) => x.role === r)?.path || 'Not configured')}</div>`,
    )
    .join('');
  $('#approval-summary').textContent = change.approval
    ? change.approval.valid
      ? `Approved by ${change.approval.approver} on ${new Date(change.approval.created).toLocaleString()}`
      : 'Approval is stale. Review and approve the current versions.'
    : 'Not approved yet';
  $('#guidance').textContent = !approvalGated(s.id)
    ? 'Work with the agent, review its evidence and save the shared outputs.'
    : 'Start the agent after approval, inspect its work, and record actual results before completing this stage.';
  $('#artifact-kind').innerHTML = boot.kinds
    .map((k) => `<option value="${k}">${escapeHtml(k)}</option>`)
    .join('');
  const previous = rememberedView(change.id);
  $('#artifact-kind').value =
    previous.stage === stage && boot.kinds.includes(previous.kind)
      ? previous.kind
      : s.id === 'planning'
        ? 'plan'
        : s.id;
  loadArtifact();
  renderHistory();
  renderApprovalVersions();
  renderActiveSessions();
}
$('#automation-scope').onchange = () => renderActiveSessions();
$('#refresh-sessions').onclick = safe(async () => {
  if (change) {
    const id = change.id;
    await refreshAgentOverview();
    if (change?.id === id) await openChange(id);
  }
});
function switchTab(t) {
  $$('.tabs button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === t);
    b.setAttribute('aria-pressed', String(b.dataset.tab === t));
  });
  $$('.tab').forEach((el) => (el.hidden = el.id !== t));
  if (t !== 'handoff' && $('#agent-terminal-panel').classList.contains('expanded'))
    setTerminalExpanded(false);
  if (t === 'handoff') setTimeout(resizeAgent, 50);
  if (t !== 'shell' && $('#shell-terminal-panel').classList.contains('expanded')) setShellExpanded(false);
  if (t === 'shell') setTimeout(() => resizeShell(), 50);
  rememberView();
}
function sendShell(data) {
  if (shellSocket?.readyState === 1) shellSocket.send(JSON.stringify({ type: 'input', data }));
}
let agentKeys = { transform: (d) => d },
  shellKeys = { transform: (d) => d };
function installMobileTerminals() {
  const syncFont = (size) => {
    term.options.fontSize = size;
    shellTerm.options.fontSize = size;
    resizeAgent();
    resizeShell();
  };
  agentKeys = installMobileKeyBar({
    terminal: term,
    container: $('#agent-terminal-panel'),
    send: sendAgent,
    onFontChange: syncFont,
  });
  shellKeys = installMobileKeyBar({
    terminal: shellTerm,
    container: $('#shell-terminal-panel'),
    send: sendShell,
    onFontChange: syncFont,
  });
  installTouchScroll(term, $('#terminal'));
  installTouchScroll(shellTerm, $('#shell-terminal'));
  trackVisualViewport(window, () => {
    if (document.body.classList.contains('terminal-open')) {
      window.scrollTo(0, 0);
      requestAnimationFrame(() => {
        resizeAgent();
        resizeShell();
      });
    }
  });
}
function resizeAgent() {
  if (!fit || $('#handoff').hidden || !$('#terminal').clientWidth || !$('#terminal').clientHeight) return;
  fit.fit();
  if (socket?.readyState === 1)
    socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
}
function setPanelExpanded(panel, button, expanded, resize, terminal) {
  panel.classList.toggle('expanded', expanded);
  button.textContent = expanded ? 'Restore' : 'Expand';
  button.setAttribute('aria-pressed', String(expanded));
  document.body.classList.toggle('terminal-open', !!$('.terminal-panel.expanded'));
  requestAnimationFrame(() => {
    resize();
    if (!matchMedia('(pointer:coarse)').matches) terminal.focus();
  });
}
function setTerminalExpanded(expanded) {
  setPanelExpanded($('#agent-terminal-panel'), $('#expand-terminal'), expanded, resizeAgent, term);
}
function setShellExpanded(expanded) {
  setPanelExpanded($('#shell-terminal-panel'), $('#expand-shell'), expanded, resizeShell, shellTerm);
}
$('#terminal-theme').onchange = (e) => setAgentTheme(e.target.value);
$('#expand-terminal').onclick = () =>
  setTerminalExpanded(!$('#agent-terminal-panel').classList.contains('expanded'));
$('#expand-shell').onclick = () =>
  setShellExpanded(!$('#shell-terminal-panel').classList.contains('expanded'));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.target.closest?.('.terminal-panel :is(.xterm, .termen)')) return;
  if ($('#agent-terminal-panel').classList.contains('expanded')) setTerminalExpanded(false);
  if ($('#shell-terminal-panel').classList.contains('expanded')) setShellExpanded(false);
});
function resizeShell() {
  if (
    !shellFit ||
    $('#shell').hidden ||
    !$('#shell-terminal').clientWidth ||
    !$('#shell-terminal').clientHeight
  )
    return;
  shellFit.fit();
  if (shellSocket?.readyState === 1)
    shellSocket.send(JSON.stringify({ type: 'resize', cols: shellTerm.cols, rows: shellTerm.rows }));
}
function attachShell(record, changeId) {
  if (shellSocket) shellSocket.close();
  shellTerm.reset();
  shellId = record.id;
  shellChange = changeId;
  $('#shell-path').textContent = record.role + ': ' + record.cwd;
  $('#shell-state').textContent = 'Connecting';
  $('#shell-start').disabled = true;
  $('#shell-stop').disabled = false;
  $$('#shell-role input').forEach((x) => (x.disabled = true));
  $('#checkout-help').textContent = 'Stop the terminal to choose a different checkout.';
  const ws = new WebSocket(
    `ws://${location.host}/?id=${encodeURIComponent(record.id)}&token=${encodeURIComponent(boot.token)}`,
  );
  shellSocket = ws;
  ws.onopen = () => {
    if (shellSocket !== ws) return;
    $('#shell-state').textContent = 'Connected';
    resizeShell();
  };
  ws.onmessage = (e) => {
    if (shellSocket !== ws) return;
    const m = JSON.parse(e.data);
    if (m.type === 'output') shellTerm.write(m.data);
    if (m.type === 'exit') {
      shellId = null;
      $('#shell-state').textContent = `Exited (${m.code})`;
      $('#shell-start').disabled = false;
      $('#shell-stop').disabled = true;
      $$('#shell-role input').forEach((x) => (x.disabled = false));
      $('#checkout-help').textContent = '';
    }
  };
  ws.onclose = () => {
    if (shellSocket === ws) $('#shell-state').textContent = 'Disconnected';
  };
}
async function loadShell() {
  if (!change) return;
  const id = change.id;
  const old = $('#shell-role input:checked')?.value;
  const labels = {
    discovery: 'Service discovery',
    service: 'Service implementation',
    api: 'API automation',
    ui: 'UI automation',
  };
  const chosen = change.repos.some((r) => r.role === old) ? old : change.repos[0]?.role;
  $('#shell-role').innerHTML = change.repos.length
    ? change.repos
        .map(
          (r) =>
            `<label class="checkout-option"><input type="radio" name="shell-role" value="${escapeHtml(r.role)}" ${r.role === chosen ? 'checked' : ''}><span><strong>${escapeHtml(labels[r.role] || r.role)}</strong><small>${escapeHtml(r.path)}</small></span></label>`,
        )
        .join('')
    : '<p class="hint">No checkouts configured. Use Configure repositories to add one.</p>';
  const record = await api(`/api/changes/${id}/shell`);
  if (change?.id !== id) return;
  if (record) {
    $$('#shell-role input').forEach((x) => {
      x.checked = x.value === record.role;
      x.disabled = true;
    });
    $('#checkout-help').textContent = 'Stop the terminal to choose a different checkout.';
    if (shellId !== record.id || shellSocket?.readyState > 1) attachShell(record, id);
  } else {
    if (shellChange !== id) {
      if (shellSocket) shellSocket.close();
      shellSocket = null;
      shellTerm.reset();
    }
    shellId = null;
    shellChange = id;
    $('#checkout-help').textContent = '';
    $('#shell-path').textContent = 'No terminal running';
    $('#shell-state').textContent = 'Disconnected';
    $('#shell-start').disabled = !change.repos.length;
    $('#shell-stop').disabled = true;
  }
}
$('#shell-start').onclick = safe(async () => {
  const id = change.id;
  const record = await api(`/api/changes/${id}/shell`, {
    method: 'POST',
    body: { role: $('#shell-role input:checked')?.value },
  });
  if (change?.id === id) attachShell(record, id);
});
$('#shell-stop').onclick = safe(async () => {
  await api(`/api/changes/${change.id}/shell`, { method: 'DELETE' });
  $('#shell-stop').disabled = true;
  $('#shell-state').textContent = 'Stopping';
});
async function init() {
  boot = await api('/api/bootstrap');
  updateNotificationButton();
  if (notificationEnabled() && 'Notification' in window && Notification.permission === 'granted')
    startNotifications();
  selected = currentStage().artifacts.slice();
  $('#provider').innerHTML = ['codex', 'claude', 'opencode']
    .map(
      (p) =>
        `<option value="${p}" ${boot.providers[p] ? '' : 'disabled'}>${{ codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode' }[p]}${boot.providers[p] ? '' : ' (not installed)'}</option>`,
    )
    .join('');
  term = new Terminal({
    cursorBlink: true,
    fontFamily: 'Menlo, monospace',
    fontSize: readFontSize(12),
    theme: { background: '#161b22', foreground: '#d1d9e0' },
  });
  fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open($('#terminal'));
  setAgentTheme(savedAgentTheme());
  installAgentKeybindings(term, sendAgent);
  shellTerm = new Terminal({
    cursorBlink: true,
    fontFamily: 'Menlo, monospace',
    fontSize: readFontSize(12),
    theme: { background: '#161b22', foreground: '#d1d9e0' },
  });
  shellFit = new FitAddon.FitAddon();
  shellTerm.loadAddon(shellFit);
  shellTerm.open($('#shell-terminal'));
  shellTerm.onData((data) => sendShell(shellKeys.transform(data)));
  term.onData((data) => sendAgent(agentKeys.transform(data)));
  window.addEventListener('resize', () => {
    resizeShell();
    resizeAgent();
  });
  new ResizeObserver(() => resizeAgent()).observe($('#terminal'));
  new ResizeObserver(() => resizeShell()).observe($('#shell-terminal'));
  installMobileTerminals();
  const agentToolbar = installTerminalClipboard(
    term,
    $('#terminal'),
    () => socket?.readyState === 1 && socket,
  );
  installTerminalSearch(term, $('#terminal'), agentToolbar);
  const shellToolbar = installTerminalClipboard(
    shellTerm,
    $('#shell-terminal'),
    () => shellId && shellSocket?.readyState === 1 && shellSocket,
  );
  installTerminalSearch(shellTerm, $('#shell-terminal'), shellToolbar);
  await loadChanges();
  if (overviewRows.length) {
    let lastId;
    try {
      lastId = localStorage.getItem('open-dev-flow-last-initiative');
    } catch {}
    const initial =
      overviewRows.find((row) => !row.archived && row.id === lastId) ||
      overviewRows.find((row) => !row.archived);
    if (initial) await openChange(initial.id);
    else {
      activityFilter.value = 'archived';
      showInitiatives(true);
      renderChangeList();
    }
  }
  startAgentOverview();
}
$('#capture').onclick = safe(async () => {
  if (!attached) return;
  const sessionId = attached,
    job = await api(`/api/sessions/${sessionId}/capture`, { method: 'POST', body: {} });
  watchCapture(job.id, change.id, sessionId);
});
$('#cancel-capture').onclick = safe(async () => {
  if (!activeCapture) return;
  const job = activeCapture;
  await api(`/api/captures/${job.id}`, { method: 'DELETE' });
  if (activeCapture?.id === job.id) {
    activeCapture = null;
    $('#capture-state').textContent =
      'Capture cancelled. The agent may still be working; wait until it is ready before retrying.';
    updateCapture();
  }
});
$('#read-artifact').onclick = () => artifactMode(false);
$('#edit-artifact').onclick = () => artifactMode(true);
$('#followup-form').onsubmit = (e) => {
  e.preventDefault();
  const question = $('#followup').value.trim();
  if (!question || $('#send-followup').disabled) return;
  socket.send(JSON.stringify({ type: 'input', data: question + '\r' }));
  $('#followup').value = '';
  toast('Question sent to the discovery session');
};
let draftWorkflow = [];
function renderInitiativeCheckouts() {
  const roles = workflowRoles(draftWorkflow.filter((item) => item.enabled).map((item) => item.id));
  $('#initiative-checkouts').hidden = !roles.length;
  for (const label of $$('#initiative-checkout-fields label')) {
    const input = label.querySelector('input');
    label.hidden = input.disabled = !roles.includes(input.name);
  }
}

function renderWorkflowBuilder() {
  const box = $('#workflow-builder-list');
  box.innerHTML = draftWorkflow
    .map((item, i) => {
      const s = boot.stages.find((x) => x.id === item.id);
      return `<div class="workflow-row"><label><input type="checkbox" data-workflow-check="${escapeHtml(s.id)}" ${item.enabled ? 'checked' : ''}><span><strong>${escapeHtml(s.title)}${s.custom ? ' <em class="custom-tag">Custom</em>' : ''}</strong><small>${escapeHtml(s.description)}</small></span></label><div class="workflow-order"><button type="button" data-move="up" data-index="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(s.title)} up">↑</button><button type="button" data-move="down" data-index="${i}" ${i === draftWorkflow.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(s.title)} down">↓</button></div></div>`;
    })
    .join('');
  $$('[data-workflow-check]').forEach(
    (el) =>
      (el.onchange = () => {
        draftWorkflow.find((x) => x.id === el.dataset.workflowCheck).enabled = el.checked;
        renderInitiativeCheckouts();
      }),
  );
  $$('[data-move]').forEach(
    (el) =>
      (el.onclick = () => {
        const i = Number(el.dataset.index),
          j = i + (el.dataset.move === 'up' ? -1 : 1);
        [draftWorkflow[i], draftWorkflow[j]] = [draftWorkflow[j], draftWorkflow[i]];
        renderWorkflowBuilder();
      }),
  );
}
function renderAddStepPositions() {
  const choice = $('#add-step-choice').value,
    position = $('#add-step-position'),
    previous = position.value;
  position.innerHTML =
    change.workflow
      .map(
        (id, i) =>
          `<option value="${i}">Before ${escapeHtml(boot.stages.find((s) => s.id === id)?.title || id)}</option>`,
      )
      .join('') + `<option value="${change.workflow.length}">At the end</option>`;
  const planIndex = change.workflow.indexOf('planning');
  position.value =
    choice === 'codacy-issues' && planIndex >= 0
      ? String(planIndex)
      : previous !== '' && Number(previous) <= change.workflow.length
        ? previous
        : String(change.workflow.length);
}
$('#add-step').onclick = safe(async () => {
  if (!boot.workflowStepInsertion) {
    toast('Restart the workspace server to add a workflow step.');
    return;
  }
  await refreshWorkflowDefinitions();
  const available = boot.stages.filter((s) => !change.workflow.includes(s.id));
  $('#add-step-choice').innerHTML = available
    .map(
      (s) =>
        `<option value="${escapeHtml(s.id)}">${escapeHtml(s.title)}${s.custom ? ' (custom)' : ''}</option>`,
    )
    .join('');
  $('#add-step-save').disabled = !available.length;
  $('#add-step-position').disabled = !available.length;
  if (!available.length) {
    toast(
      'All available workflow steps are already in this initiative. Create a custom step from the Custom steps page.',
    );
    return;
  }
  $('#add-step-position').value = '';
  renderAddStepPositions();
  $('#add-step-dialog').showModal();
});
$('#add-step-choice').onchange = renderAddStepPositions;
$('#add-step-form').onsubmit = safe(async (e) => {
  e.preventDefault();
  const changeId = change.id,
    step = $('#add-step-choice').value,
    position = Number($('#add-step-position').value),
    expectedWorkflow = change.workflow.slice();
  await api(`/api/changes/${changeId}/workflow/steps`, {
    method: 'POST',
    body: { stage: step, position, expectedWorkflow },
  });
  $('#add-step-dialog').close();
  if (change?.id === changeId) {
    await openChange(changeId);
    toast('Workflow step added');
  }
});
$('#new-change').onclick = $('#empty-new').onclick = safe(async () => {
  if (!boot.workflowCustomization) {
    toast('Restart the workspace server to create a customized initiative.');
    return;
  }
  await refreshWorkflowDefinitions();
  draftWorkflow = boot.stages.map((s) => ({ id: s.id, enabled: s.defaultEnabled !== false }));
  const fields = $('#initiative-checkout-fields');
  if (!fields.children.length) {
    for (const role of boot.roles)
      fields.append($('#repo-form').elements[role].closest('label').cloneNode(true));
  }
  $('#workflow-error').textContent = '';
  renderWorkflowBuilder();
  renderInitiativeCheckouts();
  $('#change-dialog').showModal();
});
$$('.cancel').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
$('#change-form').onsubmit = safe(async (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  const repositories = {};
  for (const role of boot.roles) {
    if (d[role]?.trim()) repositories[role] = d[role].trim();
    delete d[role];
  }
  const error = $('#workflow-error');
  error.textContent = '';
  const submit = e.target.querySelector('button:not([type])');
  if (submit.disabled) return;
  submit.disabled = true;
  let c;
  try {
    c = await api('/api/changes', {
      method: 'POST',
      body: { ...d, createJiraSubtasks: d.createJiraSubtasks === 'on', repositories, workflow: draftWorkflow.filter((x) => x.enabled).map((x) => x.id) },
    });
  } catch (failure) {
    error.textContent = failure.message;
    return;
  } finally {
    submit.disabled = false;
  }
  e.target.reset();
  $('#change-dialog').close();
  stage = draftWorkflow.find((x) => x.enabled)?.id || 'discovery';
  selected = currentStage().artifacts.slice();
  await openChange(c.id);
});
$('#repos-button').onclick = () => {
  const relevant = workflowRoles();
  for (const role of boot.roles) {
    const input = $('#repo-form').elements[role];
    input.closest('label').hidden = !relevant.includes(role);
    input.value = change.repos.find((x) => x.role === role)?.path || '';
  }
  $('#repo-dialog').showModal();
};
$('#repo-form').onsubmit = safe(async (e) => {
  e.preventDefault();
  for (const role of workflowRoles()) {
    const p = e.target.elements[role].value.trim();
    if (p) await api(`/api/changes/${change.id}/repos/${role}`, { method: 'PUT', body: { path: p } });
  }
  $('#repo-dialog').close();
  await openChange(change.id);
  toast('Repositories saved');
});
$$('.tabs button').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
$('#provider').onchange = () => {
  $('#manifest').hidden = true;
};
$('#approve').onclick = safe(async () => {
  await api(`/api/changes/${change.id}/approve`, {
    method: 'POST',
    body: { approver: $('#approver').value },
  });
  await openChange(change.id);
  toast('Plan and test data approved');
});
$('#status').onchange = safe(async () => {
  const id = change.id;
  await api(`/api/changes/${id}/stages/${stage}`, { method: 'PUT', body: { status: $('#status').value } });
  if (change?.id === id) await openChange(id);
});
for (const action of ['start', 'pause', 'resume', 'disable']) {
  const button = $('#automation-' + action);
  if (button)
    button.onclick = safe(async () => {
      const current = change;
      const state = await api(`/api/changes/${current.id}/automation`, {
        method: 'POST',
        body: {
          action,
          provider: $('#automation-provider').value,
          modes: Object.fromEntries($$('[data-mode]').map((el) => [el.dataset.mode, el.value])),
        },
      });
      if (change === current) {
        change.automation = { ...state, sessionId: null };
        renderAutomation();
        renderWorkflowStages();
        renderActiveSessions();
        if (state.status === 'paused' && state.stage && state.stage !== stage)
          $$('[data-stage]')
            .find((b) => b.dataset.stage === state.stage)
            ?.click();
      }
    });
}
setTimeout(pollAutomation, 2000);
$('#preview').onclick = safe(async () => {
  if (stage === 'implementation-review' && !boot.explicitPrReview)
    throw Error('Restart the workspace server to use PR link review.');
  selected = selectedValues();
  const m = await api(`/api/changes/${change.id}/preview`, {
    method: 'POST',
    body: {
      stage,
      selected,
      provider: $('#provider').value,
      deploymentRequest: stage === 'deployment' ? $('#deployment-request').value : undefined,
      prUrls: reviewUrls(),
      targets:
        stage === 'new-automation' ? $$('#automation-scope input:checked').map((x) => x.value) : undefined,
    },
  });
  $('#manifest').textContent = JSON.stringify(m, null, 2);
  $('#manifest').hidden = false;
});
$('#launch').onclick = safe(async () => {
  if (stage === 'implementation-review' && !boot.explicitPrReview)
    throw Error('Restart the workspace server to use PR link review.');
  selected = selectedValues();
  const s = await api(`/api/changes/${change.id}/sessions`, {
    method: 'POST',
    body: {
      stage,
      selected,
      provider: $('#provider').value,
      deploymentRequest: stage === 'deployment' ? $('#deployment-request').value : undefined,
      prUrls: reviewUrls(),
      targets:
        stage === 'new-automation' ? $$('#automation-scope input:checked').map((x) => x.value) : undefined,
    },
  });
  $('#deployment-request').value = '';
  void window.trackStageStarted?.();
  await openChange(change.id);
  $('#handoff-settings').open = false;
  attach(s.id);
  if (s.captureId) watchCapture(s.captureId, change.id, s.id);
});
bindArtifacts();
init().catch((e) => toast(e.message));

let pendingHandoff = null;
$('#export-handoff').onclick = () => {
  const options = change.sessions.filter(
    (s) => s.provider === 'opencode' && s.native_id && s.status !== 'running',
  );
  $('#export-session').innerHTML =
    '<option value="">Do not include a conversation</option>' +
    options
      .map(
        (s) =>
          `<option value="${escapeHtml(s.id)}">${escapeHtml(s.stage)} — ${escapeHtml(s.created)}</option>`,
      )
      .join('');
  $('#export-handoff-form').elements.note.value = change.handoff_note || '';
  $('#export-handoff-dialog').showModal();
};
$('#export-handoff-form').onsubmit = safe(async (e) => {
  e.preventDefault();
  const data = new FormData(e.target),
    handoff = await api(`/api/changes/${change.id}/export`, {
      method: 'POST',
      body: { note: data.get('note'), sessionId: data.get('sessionId') },
    });
  const blob = new Blob([JSON.stringify(handoff, null, 2)], { type: 'application/json' }),
    url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = 'initiative-handoff.json';
  a.click();
  URL.revokeObjectURL(url);
  $('#export-handoff-dialog').close();
  toast('Handoff downloaded');
});
$('#import-handoff').onclick = () => {
  pendingHandoff = null;
  $('#handoff-file').value = '';
  $('#handoff-preview').textContent = '';
  $('#handoff-repos').textContent = '';
  $('#handoff-import-submit').disabled = true;
  $('#import-handoff-dialog').showModal();
};
$('#handoff-file').onchange = safe(async (e) => {
  pendingHandoff = null;
  $('#handoff-import-submit').disabled = true;
  $('#handoff-preview').textContent = '';
  $('#handoff-repos').textContent = '';
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) throw Error('Handoff exceeds 15 MB');
  let handoff;
  try {
    handoff = JSON.parse(await file.text());
  } catch {
    throw Error('The handoff is not valid JSON');
  }
  const summary = await api('/api/handoffs/preview', { method: 'POST', body: { handoff } });
  pendingHandoff = handoff;
  $('#handoff-preview').textContent =
    `${summary.title} · ${summary.workflow.length} steps · ${summary.artifactCount} artifact versions · ${summary.session ? 'OpenCode conversation included' : 'No conversation included'}${summary.note ? '\nHandoff note: ' + summary.note : ''}`;
  $('#handoff-repos').innerHTML = summary.roles
    .map(
      (role) =>
        `<label>${escapeHtml(role)} checkout<input data-handoff-role="${escapeHtml(role)}" placeholder="/absolute/path/to/checkout"></label>`,
    )
    .join('');
  $('#handoff-import-submit').disabled = false;
});
$('#import-handoff-form').onsubmit = safe(async (e) => {
  e.preventDefault();
  if (!pendingHandoff) return;
  const repos = Object.fromEntries(
    $$('[data-handoff-role]')
      .map((el) => [el.dataset.handoffRole, el.value.trim()])
      .filter(([, p]) => p),
  );
  const result = await api('/api/handoffs/import', {
    method: 'POST',
    body: { handoff: pendingHandoff, repos },
  });
  $('#import-handoff-dialog').close();
  await openChange(result.id);
  toast(result.warning || 'Initiative imported');
});
