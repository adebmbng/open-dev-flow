function runningSessions() {
  return overviewLoaded
    ? agentOverview.sessions.filter((s) => s.change_id === change.id)
    : change.sessions.filter((s) => s.status === 'running');
}
function byActivity(a, b) {
  const priority = { attention: 0, ready: 1, working: 2 };
  return (priority[a.activity] ?? 3) - (priority[b.activity] ?? 3);
}
function selectSessionStage(session) {
  if (session.stage === 'initiative-engineer') return;
  if (!initiativeStages().some((x) => x.id === session.stage))
    throw Error('This session belongs to a step outside the current workflow');
  if (stage !== session.stage) {
    detachAgent();
    stage = session.stage;
    selected = currentStage().artifacts.slice();
    $('#manifest').hidden = true;
    render();
  }
}
async function closeActiveSession(button) {
  const id = button.dataset.sessionClose;
  const current = change;
  if (
    !window.confirm(
      'Close this agent session? Running work will stop. Saved artifacts and session history will remain.',
    )
  )
    return;
  button.disabled = true;
  try {
    await api('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
    if (attached === id) detachAgent();
    if (change === current) {
      current.sessions = (await api('/api/changes/' + current.id)).sessions;
      if (change === current) renderHistory();
    }
    toast('Session closed');
  } finally {
    button.disabled = false;
    await refreshAgentOverview();
  }
}
function runningStageSessions() {
  return runningSessions()
    .filter((s) => s.stage === stage)
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
}
function renderActiveSessions() {
  const container = $('#active-session-list');
  if (!container || !change) return;
  const focused = document.activeElement?.dataset;
  const sessions = runningStageSessions();
  container.innerHTML = sessions.length
    ? sessions
        .map((s, i) => {
          const isAttached = attached === s.id && socket && socket.readyState < 2;
          return `<div class="active-session-row"><div><strong>${escapeHtml(s.provider)}</strong>${i === 0 ? ' · Latest' : ''} · ${escapeHtml(activityLabel(s.activity))}<span>Started ${escapeHtml(new Date(s.created).toLocaleString())} · ${escapeHtml(s.native_id || s.id)}</span></div><div class="session-actions"><button type="button" class="secondary" data-session-attach="${escapeHtml(s.id)}" ${isAttached ? 'disabled' : ''}>${isAttached ? 'Attached' : 'Attach terminal'}</button>
 <button type="button" class="secondary" data-session-close="${escapeHtml(s.id)}" ${['queued', 'running', 'cancelling'].includes(change.automation?.status) ? 'disabled title="Pause automation first"' : ''}>Close session</button></div></div>`;
        })
        .join('')
    : '<p class="hint">No running sessions for this step. Start a session or view past sessions in History.</p>';
  container
    .querySelectorAll('[data-session-attach]')
    .forEach((button) => (button.onclick = () => attach(button.dataset.sessionAttach)));
  container
    .querySelectorAll('[data-session-close]')
    .forEach((button) => (button.onclick = safe(() => closeActiveSession(button))));
  renderStepAction(sessions);
  if (focused?.sessionAttach || focused?.sessionClose) {
    const replacement = [...container.querySelectorAll('button')].find((button) =>
      focused.sessionAttach
        ? button.dataset.sessionAttach === focused.sessionAttach
        : button.dataset.sessionClose === focused.sessionClose,
    );
    (replacement && !replacement.disabled ? replacement : $('#step-next-action')).focus({
      preventScroll: true,
    });
  }
}
function renderHistory() {
  const sessions = change.sessions.filter((x) => x.stage === stage);
  $('#history-list').innerHTML = sessions.length
    ? sessions
        .map((x) => {
          const definition = boot.stages.find((s) => s.id === x.stage);
          return `<div class="history-item"><strong>${escapeHtml(definition?.title || x.stage)}</strong> · ${escapeHtml(x.provider)} · ${escapeHtml(x.status)} · ${new Date(x.created).toLocaleString()}<br>Session: ${escapeHtml(x.native_id || x.id)}<br>Directory: ${escapeHtml(x.cwd)}<br><button class="secondary" data-attach="${x.id}">${x.status === 'running' ? 'Attach terminal' : 'View log'}</button> <button class="secondary" data-manifest="${x.id}">View handoff</button> ${x.status !== 'running' && ['claude', 'opencode'].includes(x.provider) && x.native_id ? `<button class="secondary" data-resume="${x.id}">Resume</button>` : ''}<pre id="history-${x.id}" hidden></pre></div>`;
        })
        .join('')
    : '<p class="hint">No sessions yet for this step in this initiative.</p>';
  $$('[data-attach]').forEach(
    (b) =>
      (b.onclick = safe(async () => {
        const session = sessions.find((x) => x.id === b.dataset.attach);
        if (session.status === 'running') {
          selectSessionStage(session);
          switchTab('handoff');
          if (attached !== session.id || socket?.readyState >= 2) attach(session.id);
        } else {
          const r = await fetch(`/api/sessions/${session.id}/log`);
          if (!r.ok) throw Error('Session log is unavailable');
          const p = $(`#history-${session.id}`);
          p.textContent = await r.text();
          p.hidden = false;
        }
      })),
  );
  $$('[data-resume]').forEach(
    (b) =>
      (b.onclick = safe(async () => {
        const session = sessions.find((x) => x.id === b.dataset.resume);
        selectSessionStage(session);
        const r = await api(`/api/sessions/${session.id}/resume`, { method: 'POST', body: {} });
        await openChange(change.id);
        switchTab('handoff');
        attach(r.id);
      })),
  );
  $$('[data-manifest]').forEach(
    (b) =>
      (b.onclick = () => {
        const session = sessions.find((x) => x.id === b.dataset.manifest),
          p = $(`#history-${session.id}`);
        p.textContent = JSON.stringify(JSON.parse(session.manifest), null, 2);
        p.hidden = false;
      }),
  );
}
function updateCapture() {
  const s = change?.sessions.find((x) => x.id === attached);
  const ready = !!(s && s.stage === stage && s.status === 'running' && socket?.readyState === 1);
  const pending = !!(activeCapture && activeCapture.sessionId === attached && ready);
  $('#capture').disabled = !ready || pending;
  $('#cancel-capture').hidden = !(boot.captureRecovery && pending);
  $('#send-followup').disabled = !(ready && stage === 'discovery');
  $('#followup-form').hidden = stage !== 'discovery';
}
function detachAgent() {
  const old = socket;
  socket = null;
  attached = null;
  activeCapture = null;
  if (old) old.close();
  if (term) term.reset();
  $('#session-state').textContent = 'No session attached';
  $('#capture-state').textContent = '';
  if (boot) updateCapture();
  if (change) renderActiveSessions();
}
function attach(id, retry = true) {
  detachAgent();
  attached = id;
  rememberView();
  $('#handoff-settings').open = false;
  term.reset();
  $('#session-state').textContent = 'Connecting';
  const ws = new WebSocket(
    `ws://${location.host}/?id=${encodeURIComponent(id)}&token=${encodeURIComponent(boot.token)}`,
  );
  socket = ws;
  renderActiveSessions();
  ws.onopen = () => {
    if (socket !== ws) return;
    $('#session-state').textContent =
      id === change?.automation?.engineerSessionId ? 'Engineer agent connected' : 'Connected';
    updateCapture();
    resizeAgent();
    if (boot.captureRecovery) restoreCapture(id);
  };
  ws.onmessage = (e) => {
    if (socket !== ws) return;
    const m = JSON.parse(e.data);
    if (m.type === 'output') term.write(m.data);
    if (m.type === 'exit' && m.closed) {
      detachAgent();
      return;
    }
    if (m.type === 'exit') {
      attached = null;
      rememberView();
      $('#session-state').textContent = `Exited (${m.code})`;
      safe(() => openChange(change.id))();
    }
  };
  ws.onclose = () => {
    if (socket !== ws || !attached) return;
    $('#session-state').textContent = 'Disconnected. Reattach from Running sessions.';
    updateCapture();
    renderActiveSessions();
    if (!retry) return;
    setTimeout(async () => {
      if (socket !== ws || attached !== id || !change) return;
      await refreshAgentOverview();
      if (socket !== ws || attached !== id || !change) return;
      if (runningSessions().some((session) => session.id === id)) attach(id, false);
      else safe(() => openChange(change.id))();
    }, 1200);
  };
}
function sendAgent(data) {
  if (
    socket?.readyState === 1 &&
    change?.sessions.some((s) => s.id === attached && s.stage === stage && s.status === 'running')
  )
    socket.send(JSON.stringify({ type: 'input', data }));
}
async function restoreCapture(sessionId) {
  try {
    const job = await api(`/api/sessions/${sessionId}/capture`);
    if (attached !== sessionId) return;
    if (job) watchCapture(job.id, change.id, sessionId);
    else {
      activeCapture = null;
      $('#capture-state').textContent = '';
      updateCapture();
    }
  } catch (e) {
    if (attached === sessionId) $('#capture-state').textContent = e.message;
  }
}
function watchCapture(jobId, changeId, sessionId) {
  if (activeCapture?.id === jobId) return;
  activeCapture = { id: jobId, sessionId, changeId };
  $('#capture-state').textContent = 'Waiting for the agent to prepare artifacts…';
  updateCapture();
  const poll = async () => {
    if (activeCapture?.id !== jobId) return;
    try {
      const state = await api(`/api/captures/${jobId}`);
      if (activeCapture?.id !== jobId) return;
      if (state.status === 'waiting') {
        setTimeout(poll, 2000);
        return;
      }
      activeCapture = null;
      if (state.status === 'completed') {
        if (change?.id === changeId) await openChange(changeId);
        if (attached === sessionId)
          $('#capture-state').textContent = 'Artifacts saved. Review them in Shared artifacts.';
        toast('Artifacts saved for review');
      } else if (attached === sessionId) {
        $('#capture-state').textContent = state.error || 'Artifact capture failed';
      }
      updateCapture();
    } catch (e) {
      if (activeCapture?.id === jobId) {
        activeCapture = null;
        $('#capture-state').textContent = e.message;
        updateCapture();
      }
    }
  };
  setTimeout(poll, 2000);
}
