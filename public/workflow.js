function stepStatus(id) {
  return change.stages.find((row) => row.stage === id)?.status || 'not started';
}
const automationProviders = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode' };
function renderAutomation() {
  const panel = $('#initiative-automation');
  if (!panel) return;
  panel.hidden = !change?.automation;
  if (panel.hidden) return;
  const { provider, status, stage: cursor, reason } = change.automation;
  const busy = ['queued', 'running', 'cancelling'].includes(status);
  $('#automation-provider-label').hidden = status !== 'off';
  $('#automation-start').hidden = status !== 'off';
  $('#automation-pause').hidden = !['queued', 'running', 'approval'].includes(status);
  $('#automation-resume').hidden = !['paused', 'approval'].includes(status);
  $('#automation-disable').hidden = status === 'off' || busy;
  const label = {
    off: 'Off',
    queued: 'Queued',
    running: 'Running',
    cancelling: 'Stopping',
    paused: 'Paused',
    approval: 'Waiting for approval',
    completed: 'Workflow complete',
  }[status];
  const title = boot.stages.find((s) => s.id === cursor)?.title || cursor;
  $('#automation-status').textContent = [label, automationProviders[provider], title, reason]
    .filter(Boolean)
    .join(' · ');
  const modes = $('#step-modes');
  const key = JSON.stringify([change.id, change.workflow, status === 'off']);
  if (modes.dataset.key !== key) {
    modes.dataset.key = key;
    modes.replaceChildren(
      ...initiativeStages().map((step) => {
        const label = document.createElement('label'),
          select = document.createElement('select');
        select.dataset.mode = step.id;
        select.append(
          new Option('Manual', 'manual'),
          new Option('Review', 'review'),
          new Option('Automatic', 'automatic'),
        );
        const suggested =
          step.custom || ['discovery', 'debug-issue', 'codacy-issues'].includes(step.id)
            ? 'manual'
            : ['planning', 'new-automation'].includes(step.id)
              ? 'review'
              : 'automatic';
        select.value = change.automation.modes?.[step.id] || (status === 'off' ? suggested : 'automatic');
        label.append(step.title, select);
        return label;
      }),
    );
  }
  for (const select of modes.querySelectorAll('select')) {
    select.disabled = busy || select.dataset.mode === 'deployment';
    if (select.dataset.mode === 'deployment') select.value = 'manual';
  }
  $('#automation-resume').textContent = reason ? 'Resume / retry' : 'Resume';
  const engineerButton = $('#open-engineer-session');
  if (engineerButton) {
    engineerButton.hidden = !change.automation.engineerSessionId;
    engineerButton.onclick = () => {
      switchTab('handoff');
      attach(change.automation.engineerSessionId);
    };
  }
  const engineerStatus = $('#engineer-agent-status');
  if (engineerStatus) {
    engineerStatus.hidden = !busy;
    engineerStatus.textContent = 'Engineer agent · ' + (change.automation.engineerActivity || 'Starting');
  }
  $('#launch').disabled = busy || Boolean(change.archived);
  $('#automation-start').disabled = $('#automation-resume').disabled = Boolean(change.archived);
  $('#status').disabled = busy;
}
function updateStepProgress() {
  const sessions = runningSessions();
  let completed = 0,
    skipped = 0;
  const buttons = $$('#stages [data-stage]');
  buttons.forEach((button, index) => {
    const id = button.dataset.stage;
    const status = stepStatus(id);
    if (status === 'completed') completed++;
    if (status === 'skipped') skipped++;
    const active = sessions.filter((s) => s.stage === id);
    const activity = active.sort(byActivity)[0]?.activity;
    const generating =
      ['queued', 'running', 'cancelling'].includes(change.automation?.status) &&
      change.automation.stage === id;
    const label = activity ? activityLabel(activity) : generating ? 'Generating' : status;
    button.querySelector('span').textContent = String(index + 1).padStart(2, '0') + ' · ' + label;
    button.dataset.status = status;
    button.dataset.activity = activity || '';
  });
  $('#workflow-progress').max = buttons.length || 1;
  $('#workflow-progress').value = completed + skipped;
  $('#workflow-count').textContent =
    completed + ' of ' + buttons.length + ' completed' + (skipped ? ' · ' + skipped + ' skipped' : '');
}
function renderWorkflowStages() {
  $('#stages').innerHTML = initiativeStages()
    .map(
      (x) =>
        `<button data-stage="${escapeHtml(x.id)}" class="${x.id === stage ? 'active' : ''}" aria-current="${x.id === stage ? 'step' : 'false'}"><span></span>${escapeHtml(x.title)}${x.custom ? ' (custom)' : x.optional ? ' (optional)' : ''}</button>`,
    )
    .join('');
  updateStepProgress();
  $$('[data-stage]').forEach(
    (b) =>
      (b.onclick = () => {
        if (stage !== b.dataset.stage) {
          stage = b.dataset.stage;
          const latest = runningStageSessions()[0];
          if (latest) attach(latest.id);
          else detachAgent();
        }
        updateCapture();
        selected = currentStage().artifacts.slice();
        $('#manifest').hidden = true;
        render();
        $$('[data-stage]')
          .find((button) => button.dataset.stage === stage)
          ?.focus({ preventScroll: true });
      }),
  );
}
function openApproval() {
  switchTab('artifacts');
  $('#approve-box').scrollIntoView?.({ block: 'nearest' });
  $('#approver').focus({ preventScroll: true });
}
function renderApprovalVersions() {
  const panel = $('#approval-versions');
  panel.replaceChildren();
  $('#approve-box').hidden = !change.workflow.includes('planning');
  const artifacts = [
    ['plan', 'Technical plan'],
    ['test-data', 'Test-data table'],
  ];
  for (const [kind, label] of artifacts) {
    const artifact = change.artifacts.find((item) => item.kind === kind);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    const changed = change.approval?.changedArtifacts?.includes(kind);
    button.textContent =
      label +
      ' · ' +
      (artifact?.content?.trim() ? 'v' + artifact.version : 'Missing content') +
      (changed ? ' · Changed since approval' : '');
    button.onclick = () => {
      $('#artifact-kind').value = kind;
      artifactMode(false);
      loadArtifact().catch((error) => toast(error.message));
      $('#artifact-kind').focus();
    };
    panel.append(button);
  }
  $('#approve').disabled = artifacts.some(
    ([kind]) => !change.artifacts.find((item) => item.kind === kind)?.content?.trim(),
  );
}
function renderStepAction(sessions) {
  const definition = currentStage(),
    status = $('#step-next-status'),
    button = $('#step-next-action');
  let action;
  const targets =
    stage === 'new-automation'
      ? $$('#automation-scope input:checked').map((input) => input.value)
      : [definition.role];
  const missing =
    stage === 'debug-issue' ? [] : targets.filter((role) => !change.repos.some((repo) => repo.role === role));
  if (sessions.length) {
    const session = sessions.find((item) => item.id === attached) || sessions[0];
    const connected = session.id === attached && socket?.readyState < 2;
    status.textContent = activityLabel(session.activity);
    button.textContent = connected ? 'Open terminal' : 'Attach to session';
    action = () => {
      switchTab('handoff');
      $('#handoff-settings').open = false;
      if (!connected) attach(session.id);
      $('#expand-terminal').focus();
    };
  } else if (change.archived) {
    status.textContent = 'Restore this initiative to run sessions.';
    button.textContent = 'Restore initiative';
    action = () => $('#archive').click();
  } else if ($('#launch').disabled) {
    status.textContent = 'Initiative automation is active.';
  } else if (
    stage === 'planning' &&
    stepStatus(stage) === 'completed' &&
    change.automation?.status === 'paused' &&
    !change.approval?.valid
  ) {
    status.textContent = 'Approve the saved plan and test data before resuming.';
    button.textContent = 'Review plan and test data';
    action = openApproval;
  } else if (stage === 'deployment' && stepStatus(stage) === 'completed' && !missing.length) {
    status.textContent = 'Deployment complete. You can request another environment or check status.';
    button.textContent = 'New deployment request';
    action = () => {
      switchTab('handoff');
      $('#handoff-settings').open = true;
      $('#deployment-request').focus();
    };
  } else if (['completed', 'skipped'].includes(stepStatus(stage))) {
    const pending = initiativeStages().filter((x) => !['completed', 'skipped'].includes(stepStatus(x.id)));
    const next =
      pending.find((x) => change.workflow.indexOf(x.id) > change.workflow.indexOf(stage)) || pending[0];
    status.textContent = next ? 'Step ' + $('#status').value + '.' : 'Workflow complete.';
    button.textContent = next ? 'Go to ' + next.title : 'Review artifacts';
    action = () =>
      next
        ? $$('[data-stage]')
            .find((b) => b.dataset.stage === next.id)
            .click()
        : switchTab('artifacts');
  } else if (change.automation?.reviewStep === stage) {
    status.textContent = 'Review the saved work before marking this step complete.';
    button.textContent = 'Review artifacts';
    action = () => switchTab('artifacts');
  } else if (approvalGated(stage) && !change.approval?.valid) {
    const changed = change.approval?.changedArtifacts?.map((kind) =>
      kind === 'plan' ? 'technical plan' : 'test-data table',
    );
    status.textContent = changed?.length
      ? 'Approval needed after changes to the ' + changed.join(' and ') + '.'
      : 'Approve the technical plan and test-data table to start this step.';
    button.textContent = 'Review plan and test data';
    action = openApproval;
  } else if (missing.length) {
    status.textContent =
      'Configure the ' +
      missing.join(' and ') +
      ' checkout' +
      (missing.length === 1 ? '.' : 's.') +
      (stage === 'new-automation' ? ' You can also deselect a target in the session setup.' : '');
    button.textContent = 'Configure checkout';
    action = () => $('#repos-button').click();
  } else {
    status.textContent = 'Choose an agent and review the handoff.';
    button.textContent = 'Set up session';
    action = () => {
      switchTab('handoff');
      $('#handoff-settings').open = true;
      $(stage === 'deployment' ? '#deployment-request' : '#provider').focus();
    };
  }
  button.hidden = !action;
  button.onclick = action || null;
}
async function pollAutomation() {
  const current = change;
  try {
    if (!current?.automation || current.automation.status === 'off') return;
    const prior = current.automation;
    const updated = await api(`/api/changes/${current.id}`);
    if (change !== current || current.automation !== prior) return;
    const changed =
      JSON.stringify(current.automation) !== JSON.stringify(updated.automation) ||
      JSON.stringify(current.stages) !== JSON.stringify(updated.stages);
    if (!changed) return;
    const editor = $('#artifact-content');
    const clean = editor.value === editor.defaultValue;
    current.automation = updated.automation;
    current.stages = updated.stages;
    current.artifacts = updated.artifacts;
    current.sessions = updated.sessions;
    current.approval = updated.approval;
    void loadChanges().catch((error) => toast(error.message));
    if (
      (!attached || attached !== updated.automation.engineerSessionId) &&
      updated.automation.status === 'running' &&
      updated.automation.sessionId &&
      updated.automation.sessionId !== prior.sessionId
    ) {
      stage = updated.automation.stage;
      selected = currentStage().artifacts.slice();
      render();
      switchTab('handoff');
      attach(updated.automation.sessionId);
    }
    if (updated.automation.status === 'paused' && updated.automation.stage && prior.status === 'running') {
      $$('[data-stage]')
        .find((b) => b.dataset.stage === updated.automation.stage)
        ?.click();
      if (updated.automation.reviewStep === stage) switchTab('artifacts');
    }
    renderAutomation();
    renderWorkflowStages();
    renderApprovalVersions();
    $('#status').value = stepStatus(stage);
    renderActiveSessions();
    if (clean) await loadArtifact({ preserveDraft: true });
  } catch {
  } finally {
    setTimeout(pollAutomation, 2000);
  }
}
