'use strict';

const { providers, launchAutomaticAgent, cleanScratch } = require('./automatic-agents');

const automaticStages = { discovery: ['discovery'], planning: ['plan', 'test-data'] };
const runningStates = ['queued', 'running', 'cancelling'];
const off = { provider: null, status: 'off', stage: null, reason: '' };

function processExists(pid) {
 if (!pid) return false;
 try { process.kill(pid, 0); return true; }
 catch (error) { return error.code !== 'ESRCH'; }
}

function createInitiativeAutomation({
 db, get, all, run, id, now, workflowFor, latest, approval, approvalGatedStages,
 captureKinds, requireChange, contextFor
}) {
 db.exec(`CREATE TABLE IF NOT EXISTS initiative_automation (
  change_id TEXT PRIMARY KEY, provider TEXT NOT NULL, status TEXT NOT NULL,
  stage TEXT, reason TEXT NOT NULL DEFAULT '', attempt TEXT, owner_pid INTEGER, child_pid INTEGER
 )`);
 const controllers = new Map();
 const row = change => get('SELECT * FROM initiative_automation WHERE change_id=?', change);
 const tx = work => {
  db.exec('BEGIN IMMEDIATE');
  try {
   const result = work();
   db.exec('COMMIT');
   return result;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
 };
 function recover(change) {
  const state = row(change);
  if (state && runningStates.includes(state.status) && !processExists(state.owner_pid)) {
   run(`UPDATE initiative_automation SET status='paused', reason=?, owner_pid=NULL
        WHERE change_id=? AND status=? AND owner_pid=?`, 'Server interrupted the run. Resume after the previous agent stops.', change, state.status, state.owner_pid);
  }
  const recovered = row(change);
  if (recovered?.status === 'paused' && !recovered.owner_pid && recovered.attempt && !processExists(recovered.child_pid)) {
   try {
    cleanScratch(recovered.attempt);
    run('UPDATE initiative_automation SET attempt=NULL, child_pid=NULL WHERE change_id=? AND attempt=?', change, recovered.attempt);
   } catch { /* Retry scratch cleanup on the next status read. */ }
  }
  return row(change);
 }
 function status(change) {
  const state = recover(change);
  return state ? { provider: state.provider, status: state.status, stage: state.stage, reason: state.reason } : off;
 }
 function assertIdle(change) {
  if (runningStates.includes(status(change).status)) throw Error('Pause initiative automation before changing this workflow or starting a manual session.');
 }
 function setState(change, state, stage, reason = '') {
  run('UPDATE initiative_automation SET status=?, stage=?, reason=? WHERE change_id=?', state, stage, reason, change);
 }
 function control(change, action, provider) {
  requireChange(change);
  let launch;
  tx(() => {
   const state = recover(change);
   if (action === 'pause') {
    if (!state || state.status === 'off' || state.status === 'completed') return;
    if (state.status === 'running' && !controllers.has(state.attempt)) {
     throw Error('Pause the run from the server that owns it.');
    }
    if (state.status !== 'cancelling') setState(change, state.status === 'running' ? 'cancelling' : 'paused', state.stage, 'Paused by the engineer.');
    controllers.get(state.attempt)?.abort();
    return;
   }
   if (action === 'disable') {
    assertIdle(change);
    if (processExists(state?.child_pid)) throw Error('Wait for the interrupted agent to stop first.');
    run('DELETE FROM initiative_automation WHERE change_id=?', change);
    return;
   }
   if (action !== 'start' && action !== 'resume') throw Error('Unknown automation action.');
   if (runningStates.includes(state?.status) || state?.status === 'completed') return;
   if (action === 'start') {
    if (state) throw Error('Use Resume for this initiative, or turn automation off to choose another provider.');
    if (!providers.includes(provider)) throw Error('Choose an automatic agent provider.');
    run("INSERT INTO initiative_automation(change_id,provider,status) VALUES(?,?,'paused')", change, provider);
   } else if (!state) throw Error('Start initiative automation first.');
   if (processExists(state?.child_pid)) throw Error('The previous agent is still stopping. Try Resume again once it has exited.');
   setState(change, 'queued', state?.stage ?? null);
   run('UPDATE initiative_automation SET owner_pid=? WHERE change_id=?', process.pid, change);
   launch = true;
  });
  if (launch) pump(change);
  return status(change);
 }

 function nextStage(change, workflow) {
  const statuses = new Map(all('SELECT stage,status FROM stages WHERE change_id=?', change).map(s => [s.stage, s.status]));
  for (const stage of workflow) {
   const status = statuses.get(stage);
   if (status === 'skipped') continue; // Explicit engineer decision saved in the workflow.
   if (status !== 'completed') return stage;
   if ((captureKinds[stage] || []).some(kind => !latest(change, kind)?.content.trim())) {
    throw Error(`Save the missing artifacts for completed step ${stage} before resuming.`);
   }
  }
  return null;
 }

 function pump(change, afterAttempt) {
  let job;
  try {
   job = tx(() => {
    const state = row(change);
    if (!state || (afterAttempt ? state.attempt !== afterAttempt || state.status !== 'running' : state.status !== 'queued' && state.status !== 'approval')) return;
    let stage = null;
    const finish = (status, reason) => {
     setState(change, status, stage, reason);
     run('UPDATE initiative_automation SET attempt=NULL, owner_pid=NULL, child_pid=NULL WHERE change_id=?', change);
    };
    try {
     const workflow = workflowFor(change);
     stage = nextStage(change, workflow);
     if (!stage) return finish('completed', '');
     if (get("SELECT id FROM sessions WHERE change_id=? AND status='running'", change)) {
      return finish('paused', 'Stop the active manual session before resuming automation.');
     }
     if (approvalGatedStages.includes(stage) && !approval(change)?.valid) {
      return finish('approval', approval(change) ? 'Approval is stale. Review and approve the current plan and test data.' : 'Approve the current plan and test data to continue.');
     }
     const kinds = Object.hasOwn(automaticStages, stage) && automaticStages[stage];
     if (!kinds) return finish('paused', `Complete ${stage} manually, save its artifacts, then resume automation.`);
     if (get("SELECT status FROM stages WHERE change_id=? AND stage=? AND status IN ('blocked','awaiting engineer')", change, stage)) {
      return finish('paused', 'Resolve the stage status before resuming automation.');
     }
     if (kinds.some(kind => latest(change, kind))) {
      return finish('paused', 'This step already has saved artifacts. Review or finish it manually before resuming.');
     }
     const context = contextFor(change, stage);
     const attempt = id();
     setState(change, 'running', stage);
     run('UPDATE initiative_automation SET attempt=?, owner_pid=?, child_pid=NULL WHERE change_id=?', attempt, process.pid, change);
     return { stage, kinds, context, attempt, provider: state.provider };
    } catch (error) { return finish('paused', error.message); }
   });
  } catch (error) {
   // The durable claim remains available for recovery if the database is unavailable.
   console.error('Could not update initiative automation:', error.message);
   return;
  }
  if (job) void generate(change, job);
 }

 async function generate(change, job) {
  const { stage, attempt, provider, kinds, context } = job;
  const controller = new AbortController();
  controllers.set(attempt, controller);
  try {
   const artifacts = await launchAutomaticAgent(provider, kinds, context, attempt, controller.signal, pid => {
    const claim = run("UPDATE initiative_automation SET child_pid=? WHERE change_id=? AND attempt=? AND status='running'", pid, change, attempt);
    if (!claim.changes) throw Error('The automatic attempt no longer owns this step.');
   });
   const saved = tx(() => {
    const current = row(change);
    if (current?.attempt !== attempt || current.status !== 'running') return false;
    if (nextStage(change, workflowFor(change)) !== stage ||
        JSON.stringify(contextFor(change, stage)) !== JSON.stringify(context) ||
        kinds.some(kind => latest(change, kind))) {
     throw Error('Workflow inputs changed during generation. Review them before resuming.');
    }
    for (const kind of kinds) run('INSERT INTO artifacts VALUES(?,?,?,?,?)', change, kind, 1, artifacts[kind], now());
    run("INSERT OR REPLACE INTO stages VALUES(?,?,'completed')", change, stage);
    const next = nextStage(change, workflowFor(change));
    setState(change, next ? 'running' : 'completed', next);
    run('UPDATE initiative_automation SET child_pid=NULL WHERE change_id=?', change);
    if (!next) run('UPDATE initiative_automation SET attempt=NULL, owner_pid=NULL WHERE change_id=?', change);
    return Boolean(next);
   });
   if (saved) pump(change, attempt);
   else pauseAttempt(change, attempt);
  } catch (error) {
   pauseAttempt(change, attempt, error.message);
  } finally { controllers.delete(attempt); }
 }
 function pauseAttempt(change, attempt, reason) {
  run(`UPDATE initiative_automation SET status='paused', reason=CASE WHEN status='cancelling' THEN reason ELSE ? END,
   attempt=NULL, owner_pid=NULL, child_pid=NULL WHERE change_id=? AND attempt=? AND status IN ('running','cancelling')`,
  reason || 'Automatic generation interrupted.', change, attempt);
 }
 function approved(change) {
  if (status(change).status === 'approval') pump(change);
 }

 function workflowChanged(change) {
  run(`UPDATE initiative_automation SET status='paused', reason=?
       WHERE change_id=? AND status='completed'`, 'Workflow changed. Resume to check the remaining steps.', change);
 }

 return { control, status, assertIdle, approved, workflowChanged };
}

module.exports = { createInitiativeAutomation };
