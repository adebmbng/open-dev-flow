'use strict';
const providers = ['codex','claude','opencode'];
const { setTimeout: delay } = require('node:timers/promises');

function createInitiativeAutomation({db,get,run,id,workflowFor,latest,captureKinds,requireChange,driver}) {
 db.exec(`CREATE TABLE IF NOT EXISTS initiative_automation (
  change_id TEXT PRIMARY KEY, provider TEXT NOT NULL, status TEXT NOT NULL,
  stage TEXT, reason TEXT NOT NULL DEFAULT '', attempt TEXT, owner_pid INTEGER, child_pid INTEGER
 )`);
 db.exec("UPDATE initiative_automation SET status='paused', reason='Server restarted. Inspect the previous session before resuming.' WHERE status IN ('running','queued','cancelling','approval')");
 if(!db.prepare('PRAGMA table_info(initiative_automation)').all().some(c=>c.name==='modes'))
  db.exec("ALTER TABLE initiative_automation ADD COLUMN modes TEXT NOT NULL DEFAULT '{}'");
 if(!db.prepare('PRAGMA table_info(initiative_automation)').all().some(c=>c.name==='review_step'))
  db.exec('ALTER TABLE initiative_automation ADD COLUMN review_step TEXT');
 const jobs = new Map();
 const lastSessions = new Map();
 const row = change => get('SELECT * FROM initiative_automation WHERE change_id=?',change);
 function status(change) {
  const state = row(change);
  return {reviewStep:state?.review_step??null,modes:JSON.parse(state?.modes||'{}'),provider:state?.provider ?? null,status:state?.status ?? 'off',stage:state?.stage ?? null,
   reason:state?.reason ?? '',engineerSessionId:driver.engineerSession(change) ?? null,engineerActivity:jobs.get(change)?.activity ?? null,sessionId:jobs.get(change)?.session ?? lastSessions.get(change) ?? null};
 }
 function assertIdle(change) {
  if (jobs.has(change)) throw Error('Pause automation before changing the workflow or starting another session.');
 }
 function workflowChanged(change) {
  run("UPDATE initiative_automation SET status='paused' WHERE change_id=? AND status='completed'",change);
 }
 function ownsSession(change,session) {
  const job=jobs.get(change);
  return !!job && (job.session===session || job.engineer===session) && !job.controller.signal.aborted;
 }
 function control(change,action,provider,modes) {
  requireChange(change);
  const state = row(change), job = jobs.get(change);
  if (action === 'pause') {
   if (job) { job.reason = 'Paused. You can use the session terminal and resume when ready.'; job.controller.abort(); }
  } else if (action === 'disable') {
   assertIdle(change);
   run('DELETE FROM initiative_automation WHERE change_id=?',change);
   lastSessions.delete(change);
   const engineer=driver.engineerSession(change);
   if(engineer)void driver.close(engineer).catch(console.error);
  } else if (action === 'start' || action === 'resume') {
   if(requireChange(change).archived)throw Error('Restore the initiative before starting automation.');
   if (job || state?.status === 'completed') return status(change);
   if (action === 'start' && (state || !providers.includes(provider))) throw Error('Choose a provider for a new run, or resume the existing run.');
   if (action === 'resume' && !state) throw Error('Start automation first.');
   const workflow=workflowFor(change);
   if(modes!==undefined && (!modes || typeof modes!=='object' || Array.isArray(modes) ||
    Object.entries(modes).some(([step,mode])=>!workflow.includes(step)||!['manual','automatic','review'].includes(mode))))
    throw Error('Invalid automation step or mode.');
   provider = state?.provider ?? provider;
   if (!state) run("INSERT INTO initiative_automation(change_id,provider,status) VALUES(?,?,'paused')",change,provider);
   if(modes!==undefined)run('UPDATE initiative_automation SET modes=? WHERE change_id=?',JSON.stringify(modes),change);
   const configured=status(change);
   const next = {controller:new AbortController(),modes:configured.modes};
   jobs.set(change,next);
   void execute(change,provider,next);
  } else throw Error('Unknown automation action.');
  return status(change);
 }
 async function execute(change,provider,job) {
  const signal = job.controller.signal;
  let stage = null;
  try {
   for (stage of workflowFor(change)) {
    signal.throwIfAborted();
    const saved = get('SELECT status FROM stages WHERE change_id=? AND stage=?',change,stage)?.status;
    const mode=stage==='deployment'?'manual':job.modes[stage]||'automatic';
    if(row(change).review_step===stage){
     if(mode==='review'&&!['completed','skipped'].includes(saved))
      throw Error('Review the saved artifacts and mark this step completed before resuming.');
     run('UPDATE initiative_automation SET review_step=NULL WHERE change_id=?',change);
    }
    if (saved === 'skipped') continue;
    if(mode==='manual'&&saved!=='completed')throw Error('Complete this step manually, then resume automation.');
    const kinds = captureKinds[stage];
    const artifacts = () => kinds.map(kind => latest(change,kind));
    const verify = () => artifacts().every(a => a?.content.trim());
    const consult = async context => {
     job.activity = context.artifacts ? 'Reviewing shared artifacts' : 'Reviewing the coding session';
     job.engineer ??= driver.openEngineer(change,provider);
     const decision = await driver.consult(job.engineer,{stage,initiative:requireChange(change),...context},signal);
     signal.throwIfAborted();
     if (decision.action === 'pause') throw Error(decision.message || 'The engineer agent reported a blocker.');
     return decision;
    };
    run("UPDATE initiative_automation SET status='running',stage=?,reason='' WHERE change_id=?",stage,change);
    if (saved === 'completed') {
     if (!verify()) throw Error('A completed step is missing required artifacts.');
     if (stage === 'planning' && !driver.approved(change)) {
      if(mode!=='automatic')throw Error('Approve the saved plan and test data before resuming.');
      const snapshot = artifacts();
      if ((await consult({task:'Review saved plan and test data for approval. Complete to approve.',artifacts:snapshot})).action !== 'complete')
       throw Error('The engineer agent did not approve the saved plan.');
      driver.finish(change,stage,snapshot);
     }
     continue;
    }
    job.activity = 'Starting the coding session';
    const session = driver.open(change,stage,provider);
    job.session = session.id;
    job.engineer ??= driver.openEngineer(change,provider);
    lastSessions.set(change,session.id);
    let capture = session.captureId, reviewed = null;
    for (let turn=0;turn<20;turn++) {
     signal.throwIfAborted();
     job.activity = capture ? 'Waiting for shared artifacts' : 'Waiting for the coding agent';
     const observation = await driver.observe(session.id,capture,signal);
     if (observation.captured) {
      reviewed = artifacts();
      if(mode==='review'){
       signal.throwIfAborted();
       run('UPDATE initiative_automation SET review_step=? WHERE change_id=?',stage,change);
       await driver.close(session.id);
       lastSessions.delete(change);
       throw Error(stage==='planning'?'Review and approve the plan and test data, mark this step completed, then resume.':'Review the saved artifacts, mark this step completed, then resume.');
      }
     }
     const decision = await consult({...observation,artifacts:reviewed});
     signal.throwIfAborted();
     if (decision.action === 'complete') {
      if (!reviewed || !verify()) throw Error('Generate shared artifacts before completing the step.');
      job.activity = stage==='planning' ? 'Approving the plan and test data' : 'Completing the step';
      driver.finish(change,stage,reviewed,session.id);
      await driver.close(session.id);
      job.session = null;
      lastSessions.delete(change);
      break;
     }
     if (decision.action === 'capture') {
      if (reviewed) throw Error('Request revisions before recapturing.');
      if (observation.capturePending) throw Error('The coding agent still needs to finish the existing capture.');
      capture = driver.capture(session.id,observation.revision);
     } else {
      driver.send(session.id,decision.message,observation.revision);
      if (!observation.capturePending) capture = null;
      reviewed = null;
     }
     if (turn === 19) throw Error('The engineer agent reached the turn limit.');
     await delay(500,undefined,{signal});
    }
   }
   const engineer=job.engineer ?? driver.engineerSession(change);
   if(engineer)await driver.close(engineer);
   run("UPDATE initiative_automation SET status='completed',stage=NULL,reason='' WHERE change_id=?",change);
  } catch (error) {
   run("UPDATE initiative_automation SET status='paused',stage=?,reason=? WHERE change_id=?",stage,job.reason || error.message,change);
  } finally { jobs.delete(change); }
 }
 return {control,status,assertIdle,workflowChanged,ownsSession,approved(){}};
}
module.exports = {createInitiativeAutomation};
