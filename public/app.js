const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
let boot,change=null,stage='discovery',selected=[],term,socket,fit,attached=null,previewRevision=0,shellTerm,shellFit,shellSocket,shellId=null,shellChange=null,reviewLinksEdited=false,activeCapture=null,changeLoadId=0;
// Mermaid's HTML labels use foreignObject, which the SVG sanitizer removes.
// Render labels as SVG text and prevent diagram directives from re-enabling HTML labels.
mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,secure:[...mermaid.mermaidAPI.defaultConfig.secure,'htmlLabels']});
const agentThemes={workspace:{background:'#161b22',foreground:'#d1d9e0'},midnight:{background:'#161b2a',foreground:'#e3e8f4',cursor:'#9fd9ee',selectionBackground:'#415579',black:'#202838',red:'#f38a91',green:'#9bcc9c',yellow:'#e8ca84',blue:'#8cb6ed',magenta:'#c3a5e8',cyan:'#8fd2d2',white:'#dce4f2',brightBlack:'#8590a4',brightRed:'#ffa4a8',brightGreen:'#b3e3b2',brightYellow:'#f5dfa0',brightBlue:'#aecfff',brightMagenta:'#ddbeff',brightCyan:'#b2e9e8',brightWhite:'#ffffff'},original:{background:'#000000',foreground:'#ffffff'}};
function setAgentTheme(name){const key=Object.hasOwn(agentThemes,name)?name:'workspace',theme=agentThemes[key];$('#terminal-theme').value=key;$('#agent-terminal-panel').style.setProperty('--agent-terminal-bg',theme.background);if(term)term.options.theme=theme;try{localStorage.setItem('open-dev-flow-agent-theme',key)}catch{}}
function savedAgentTheme(){try{return localStorage.getItem('open-dev-flow-agent-theme')||'workspace'}catch{return 'workspace'}}

const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(url,options={}){const r=await fetch(url,{...options,headers:{'Content-Type':'application/json','x-workflow-token':boot?.token||'',...(options.headers||{})},body:options.body===undefined?undefined:JSON.stringify(options.body)});const body=await r.json();if(!r.ok)throw Error(body.error||'Request failed');return body;}
function toast(s){const t=$('#toast');t.textContent=s;t.style.display='block';clearTimeout(t.timer);t.timer=setTimeout(()=>t.style.display='none',4500);}
function safe(fn){return async(...args)=>{try{await fn(...args)}catch(e){toast(e.message)}}}
let overviewRows=[],agentOverview={sessions:[]},overviewLoaded=false,overviewBusy=false;
const notificationPreference='open-dev-flow-notifications';
let notificationTimer=null,notificationCursor=null,notificationEpoch=null,notificationPolling=false;
function notificationEnabled(){try{return localStorage.getItem(notificationPreference)==='enabled'}catch{return false}}
function updateNotificationButton(){const button=$('#notifications-toggle');if(!('Notification' in window)){button.disabled=true;button.textContent='Notifications unavailable';return}if(Notification.permission==='denied'){button.textContent='Notifications blocked';return}button.textContent=notificationEnabled()&&Notification.permission==='granted'?'Disable notifications':'Enable notifications'}
function stopNotifications(){if(notificationTimer)clearInterval(notificationTimer);notificationTimer=null;notificationCursor=null;notificationEpoch=null}
async function pollAgentEvents(){if(notificationPolling)return;notificationPolling=true;try{const suffix=notificationCursor===null?'':'?after='+encodeURIComponent(notificationCursor);const data=await api('/api/agent-events'+suffix);if(notificationCursor!==null&&data.epoch===notificationEpoch&&notificationEnabled()&&Notification.permission==='granted'){for(const event of data.events){const stageName=boot.stages.find(s=>s.id===event.stage)?.title||event.stage;const message=event.type==='artifacts-ready'?stageName+': shared artifacts are ready.':event.type==='agent-attention'?stageName+': agent may need your attention.':event.type==='agent-ready'?stageName+': agent is ready for input.':stageName+(event.code===0?': agent session ended.':': agent session failed (exit '+event.code+').');const n=new Notification(event.title,{body:message,tag:'workflow-'+event.type+'-'+event.sessionId});n.onclick=()=>{window.focus();n.close();if(event.changeId)safe(async()=>{await openChange(event.changeId);if(change?.id!==event.changeId)return;const session=change.sessions.find(s=>s.id===event.sessionId);if(!session)return;selectSessionStage(session);if(session.status==='running'){switchTab('handoff');if(attached!==session.id||!socket||socket.readyState>=2)attach(session.id)}else switchTab('history')})()}}}notificationCursor=data.cursor;notificationEpoch=data.epoch}catch{}finally{notificationPolling=false}}
function startNotifications(){stopNotifications();pollAgentEvents();notificationTimer=setInterval(pollAgentEvents,5000)}
$('#notifications-toggle').onclick=async()=>{if(!('Notification' in window))return;if(Notification.permission==='denied'){toast('Notifications are blocked. Enable them in your browser settings.');return}if(notificationEnabled()&&Notification.permission==='granted'){try{localStorage.removeItem(notificationPreference)}catch{}stopNotifications();updateNotificationButton();return}try{const permission=await Notification.requestPermission();if(permission!=='granted'){updateNotificationButton();return}localStorage.setItem(notificationPreference,'enabled');updateNotificationButton();startNotifications()}catch{toast('Could not enable browser notifications.')}};
function approvalGated(id){return (boot.approvalGatedStages||['baseline-api','baseline-ui','implementation','implementation-review','new-automation']).includes(id)}
function currentStage(){return boot.stages.find(s=>s.id===stage)}
function initiativeStages(){return (change?.workflow||boot.stages.map(s=>s.id)).map(id=>boot.stages.find(s=>s.id===id)).filter(Boolean)}
function reviewUrls(){return stage==='implementation-review'?$('#review-pr-urls').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):undefined}
function selectedValues(){return $$('#selection input:checked').map(e=>e.value)}
function activityLabel(value){return ({attention:'Needs attention',ready:'Ready for input',working:'Working',unknown:'Running · state unknown'})[value]||'Running · state unknown'}
const searchInitiatives = $('#initiative-search');
const activityFilter = $('#initiative-filter');
searchInitiatives.oninput = activityFilter.onchange = renderChangeList;
function clearInitiativeFilters() {
  searchInitiatives.value = '';
  activityFilter.value = 'all';
}
$('#reset-filters').onclick = () => {
  clearInitiativeFilters();
  renderChangeList();
  searchInitiatives.focus();
};

function renderChangeList() {
  const focused = document.activeElement?.dataset;
  const priority = {attention:0, ready:1, working:2};
  const byChange = Map.groupBy(agentOverview.sessions, session => session.change_id);
  const query = searchInitiatives.value.trim().toLowerCase();
  const filter = activityFilter.value;
  const filtered = Boolean(query || filter !== 'all');
  const rows = overviewRows.filter(c => {
    if (query && ![c.title, c.description, c.jira_url].some(value => value?.toLowerCase().includes(query))) return false;
    const sessions = byChange.get(c.id);
    if (filter === 'active') return sessions?.length;
    if (filter === 'input') return sessions?.some(s => s.activity === 'attention' || s.activity === 'ready');
    return true;
  });
  $('#initiative-filters').hidden = !overviewRows.length;
  $('#reset-filters').hidden = !filtered;
  $('#initiative-results').textContent = !filtered ? '' : rows.length ? rows.length + ' of ' + overviewRows.length : 'No matching initiatives';
  $('#changes').innerHTML = rows.map(c => {
    const active = byChange.get(c.id) || [];
    active.sort((a,b) => (priority[a.activity] ?? 3) - (priority[b.activity] ?? 3));
    const highest = active[0];
    return `<div class="initiative-list-item"><button data-change="${escapeHtml(c.id)}" class="${change?.id===c.id?'selected':''}" aria-current="${change?.id===c.id?'true':'false'}">${escapeHtml(c.title)}${highest?`<span class="initiative-activity ${escapeHtml(highest.activity)}">${active.length} active · ${escapeHtml(activityLabel(highest.activity))}</span>`:''}</button>${active.length?`<div class="initiative-agents">${active.map(s=>`<button type="button" data-overview-session="${escapeHtml(s.id)}" data-overview-change="${escapeHtml(c.id)}" data-overview-stage="${escapeHtml(s.stage)}"><span>${escapeHtml(boot.stages.find(x=>x.id===s.stage)?.title||s.stage)} · ${escapeHtml(s.provider)}</span><small class="activity-${escapeHtml(s.activity)}">${escapeHtml(activityLabel(s.activity))}</small></button>`).join('')}</div>`:''}</div>`}).join('');
  $$('[data-change]').forEach(b=>b.onclick=safe(()=>openChange(b.dataset.change)));$$('[data-overview-session]').forEach(b=>b.onclick=safe(async()=>{const id=b.dataset.overviewChange,sessionId=b.dataset.overviewSession,sessionStage=b.dataset.overviewStage;await openChange(id);if(change?.id!==id)return;const session=change.sessions.find(s=>s.id===sessionId&&s.status==='running'&&s.stage===sessionStage);if(!session){toast('This session is no longer running.');await refreshAgentOverview();return}selectSessionStage(session);switchTab('handoff');attach(session.id)}));
  if(focused?.change||focused?.overviewSession)$$('#changes button').find(button=>focused.change?button.dataset.change===focused.change:button.dataset.overviewSession===focused.overviewSession)?.focus({preventScroll:true});}
async function refreshWorkflowDefinitions(){
 const latest=await api('/api/bootstrap');
 for(const key of ['stages','kinds','approvalGatedStages'])boot[key]=latest[key]??boot[key];
}
async function loadChanges(){overviewRows=await api('/api/changes');renderChangeList();}
async function refreshAgentOverview(){if(overviewBusy)return;overviewBusy=true;try{const result=await api('/api/agent-status');const changed=!overviewLoaded||JSON.stringify(agentOverview)!==JSON.stringify(result);agentOverview=result;overviewLoaded=true;if(changed){renderChangeList();if(change){updateStepProgress();renderActiveSessions()}}}catch{}finally{overviewBusy=false}}
function startAgentOverview(){const tick=async()=>{await refreshAgentOverview();setTimeout(tick,5000)};tick()}

async function openChange(id){const requestId=++changeLoadId;if(change?.id!==id){detachAgent();if($('#automation-provider'))$('#automation-provider').value='';reviewLinksEdited=false;$('#review-pr-urls').value='';}const loaded=await api(`/api/changes/${id}`);if(requestId!==changeLoadId)return;if (!overviewRows.some(row => row.id === id)) clearInitiativeFilters();
  change=loaded;
  document.title = change.title + ' · open-dev-flow';
  try { localStorage.setItem('open-dev-flow-last-initiative', id); } catch {}
  change.workflow=change.workflow||boot.stages.map(s=>s.id);if(!change.workflow.includes(stage)){stage=change.workflow[0];selected=currentStage().artifacts.slice();}$('#empty').hidden=true;$('#content').hidden=false;$('#title').textContent=change.title;$('#description').textContent=change.description;$('#delegation-note').textContent=change.handoff_note?'Handoff note: '+change.handoff_note:'';const refs=$('#initiative-references');refs.replaceChildren();for(const [label,url] of [['Jira',change.jira_url],['PRD',change.prd_url]])if(url){const a=document.createElement('a');a.href=url;a.textContent=label;a.target='_blank';a.rel='noopener noreferrer';refs.append(a,document.createTextNode('  '));}await loadChanges();await refreshAgentOverview();if(requestId!==changeLoadId)return;render();updateCapture();await showOverlaps();await loadShell();}
async function showOverlaps(){if(!change)return;const id=change.id;const overlaps=await api(`/api/changes/${id}/overlaps`);if(change?.id!==id)return;$('#overlap-note').textContent=overlaps.length?'Shared checkout in use: '+overlaps.map(x=>`${x.title} (${x.stage}; ${x.shared.map(r=>r.path).join(', ')})`).join('; ')+'. Concurrent agents may change the same files.':'';}
function workflowArtifacts(){return boot.kinds.filter(k=>change.workflow.includes(k==='plan'||k==='test-data'?'planning':k));}
function workflowRoles(workflow=change.workflow){const selectedStages=boot.stages.filter(s=>workflow.includes(s.id));const roles=new Set(selectedStages.map(s=>s.role).filter(Boolean));if(workflow.includes('new-automation')){roles.add('api');roles.add('ui');}return boot.roles.filter(role=>roles.has(role));}
const automationProviders = {codex:'Codex', claude:'Claude Code', opencode:'OpenCode'};
function renderAutomation(){
 const panel=$('#initiative-automation');
 if(!panel)return;
 panel.hidden=!change?.automation;
 if(panel.hidden)return;
 const {provider,status,stage:cursor,reason}=change.automation;
 const busy=['queued','running','cancelling'].includes(status);
 $('#automation-provider-label').hidden=status!=='off';
 $('#automation-start').hidden=status!=='off';
 $('#automation-pause').hidden=!['queued','running','approval'].includes(status);
 $('#automation-resume').hidden=!['paused','approval'].includes(status);
 $('#automation-disable').hidden=status==='off'||busy;
 const label={off:'Off',queued:'Queued',running:'Running',cancelling:'Stopping',paused:'Paused',approval:'Waiting for approval',completed:'Workflow complete'}[status];
 const title=boot.stages.find(s=>s.id===cursor)?.title||cursor;
 $('#automation-status').textContent=[label,automationProviders[provider],title,reason].filter(Boolean).join(' · ');
 const engineerButton=$('#open-engineer-session');
 if(engineerButton){
  engineerButton.hidden=!change.automation.engineerSessionId;
  engineerButton.onclick=()=>{switchTab('handoff');attach(change.automation.engineerSessionId);};
 }
 const engineerStatus=$('#engineer-agent-status');
 if(engineerStatus){
  engineerStatus.hidden=!busy;
  engineerStatus.textContent='Engineer agent · '+(change.automation.engineerActivity||'Starting');
 }
 $('#launch').disabled=busy;
 $('#status').disabled=busy;
}
function updateStepProgress() {
 const statuses = new Map(change.stages.map(row => [row.stage, row.status]));
 const sessions = overviewLoaded ? agentOverview.sessions.filter(s => s.change_id === change.id)
   : change.sessions.filter(s => s.status === 'running');
 let completed = 0, skipped = 0;
 const buttons = $$('#stages [data-stage]');
 buttons.forEach((button, index) => {
  const id = button.dataset.stage;
  const status = statuses.get(id) || 'not started';
  if (status === 'completed') completed++;
  if (status === 'skipped') skipped++;
  const active = sessions.filter(s => s.stage === id);
  const activity = ['attention','ready','working','unknown'].find(value => active.some(s => s.activity === value));
  const generating = ['queued','running','cancelling'].includes(change.automation?.status) && change.automation.stage === id;
  const label = activity ? activityLabel(activity) : generating ? 'Generating' : status;
  button.querySelector('span').textContent = String(index+1).padStart(2,'0') + ' · ' + label;
  button.dataset.status = status;
  button.dataset.activity = activity || '';
 });
 $('#workflow-progress').max = buttons.length || 1;
 $('#workflow-progress').value = completed + skipped;
 $('#workflow-count').textContent = completed + ' of ' + buttons.length + ' completed' + (skipped ? ' · ' + skipped + ' skipped' : '');
}
function renderWorkflowStages(){
 $('#stages').innerHTML=initiativeStages().map(x=>`<button data-stage="${escapeHtml(x.id)}" class="${x.id===stage?'active':''}" aria-current="${x.id===stage?'step':'false'}"><span></span>${escapeHtml(x.title)}${x.custom?' (custom)':x.optional?' (optional)':''}</button>`).join('');
 updateStepProgress();
 $$('[data-stage]').forEach(b=>b.onclick=()=>{if(stage!==b.dataset.stage){detachAgent();}stage=b.dataset.stage;updateCapture();selected=currentStage().artifacts.slice();$('#manifest').hidden=true;render();$$('[data-stage]').find(button=>button.dataset.stage===stage)?.focus({preventScroll:true})});}
function render(){const s=currentStage();renderAutomation();renderWorkflowStages();$('#stage-number').textContent=initiativeStages().indexOf(s)+1;$('#stage-title').textContent=s.title;$('#stage-description').textContent=s.description+(s.optional?' This stage is optional; you can mark it skipped.':'');$('#skip-option').hidden=!s.optional;$('#skip-option').disabled=!s.optional;$('#automation-scope').hidden=s.id!=='new-automation';$('#review-pr-scope').hidden=s.id!=='implementation-review';if(s.id==='implementation-review'&&!reviewLinksEdited)$('#review-pr-urls').value=(change.suggestedReviewPrUrls||[]).join('\n');$('#status').value=change.stages.find(x=>x.stage===stage)?.status||'not started';$('#selection').innerHTML=workflowArtifacts().map(k=>{const a=change.artifacts.find(x=>x.kind===k);return `<label><input type="checkbox" value="${k}" ${selected.includes(k)?'checked':''} ${!a?'disabled':''}> ${escapeHtml(k)} ${a?`v${a.version}`:'(not saved)'}</label>`}).join('');$('#debug-note').hidden=s.id!=='debug-issue';$('#codacy-note').hidden=s.id!=='codacy-issues';$('#approval-note').textContent=approvalGated(s.id)&&!change.approval?.valid?'The saved plan and test-data table need current approval before this stage can start.':'';$('#repo-summary').innerHTML=workflowRoles().map(r=>`<div class="repo-row"><strong>${escapeHtml(r)}</strong>${escapeHtml(change.repos.find(x=>x.role===r)?.path||'Not configured')}</div>`).join('');$('#approval-summary').textContent=change.approval?(change.approval.valid?`Approved by ${change.approval.approver} on ${new Date(change.approval.created).toLocaleString()}`:'Approval is stale. Review and approve the current versions.'):'Not approved yet';$('#guidance').textContent=!approvalGated(s.id)?'Work with the agent, review its evidence and save the shared outputs.':'Start the agent after approval, inspect its work, and record actual results before completing this stage.';$('#artifact-kind').innerHTML=boot.kinds.map(k=>`<option value="${k}">${escapeHtml(k)}</option>`).join('');$('#artifact-kind').value=s.id==='planning'?'plan':s.id;loadArtifact();renderHistory();renderApprovalVersions();renderActiveSessions();}
async function loadArtifact({preserveDraft=false}={}){const kind=$('#artifact-kind').value,current=change;const versions=await api(`/api/changes/${current.id}/artifacts/${kind}/versions`);if(change!==current||$('#artifact-kind').value!==kind||(preserveDraft&&$('#artifact-content').value!==$('#artifact-content').defaultValue))return;$('#versions').innerHTML=versions.length?versions.map(v=>`<option value="${v.version}">Version ${v.version} · ${new Date(v.created).toLocaleString()}</option>`).join(''):'<option>No saved versions</option>';$('#artifact-content').defaultValue=$('#artifact-content').value=versions[0]?.content||'';$('#versions').onchange=()=>{$('#artifact-content').defaultValue=$('#artifact-content').value=versions.find(v=>String(v.version)===$('#versions').value)?.content||'';renderArtifact()};await renderArtifact();}
async function renderArtifact(){const revision=++previewRevision,container=$('#artifact-preview'),content=$('#artifact-content').value;container.innerHTML=content.trim()?DOMPurify.sanitize(marked.parse(content)):'<p class="empty-artifact">No saved content yet. Generate an artifact from the session or write one in Markdown.</p>';const diagrams=[...container.querySelectorAll('pre > code.language-mermaid')];for(let i=0;i<diagrams.length;i++){const code=diagrams[i];try{const result=await mermaid.render(`diagram-${revision}-${i}`,code.textContent);if(revision!==previewRevision)return;const div=document.createElement('div');div.className='diagram';div.innerHTML=DOMPurify.sanitize(result.svg,{USE_PROFILES:{svg:true,svgFilters:true}});code.parentElement.replaceWith(div);}catch{if(revision!==previewRevision)return;code.parentElement.insertAdjacentText('beforebegin','Diagram could not be rendered. Source follows.');}}}
function artifactMode(edit){$('#artifact-content').hidden=!edit;$('#artifact-preview').hidden=edit;$('#read-artifact').classList.toggle('active',!edit);$('#edit-artifact').classList.toggle('active',edit);if(!edit)renderArtifact();}
function selectSessionStage(session){if(!initiativeStages().some(x=>x.id===session.stage))throw Error('This session belongs to a step outside the current workflow');if(stage!==session.stage){detachAgent();stage=session.stage;selected=currentStage().artifacts.slice();$('#manifest').hidden=true;render();}}
async function closeActiveSession(button) {
 const id = button.dataset.sessionClose;
 const current = change;
 if (!window.confirm('Close this agent session? Running work will stop. Saved artifacts and session history will remain.')) return;
 button.disabled = true;
 try {
  await api('/api/sessions/' + encodeURIComponent(id), {method:'DELETE'});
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
function renderActiveSessions(){const container=$('#active-session-list');if(!container||!change)return;const focused=document.activeElement?.dataset;const sessions=(overviewLoaded?agentOverview.sessions.filter(s=>s.change_id===change.id).map(s=>({...s,status:'running'})):change.sessions).filter(s=>s.stage===stage&&s.status==='running').slice().sort((a,b)=>String(b.created).localeCompare(String(a.created)));container.innerHTML=sessions.length?sessions.map((s,i)=>{const isAttached=attached===s.id&&socket&&socket.readyState<2;return `<div class="active-session-row"><div><strong>${escapeHtml(s.provider)}</strong>${i===0?' · Latest':''} · ${escapeHtml(activityLabel(s.activity))}<span>Started ${escapeHtml(new Date(s.created).toLocaleString())} · ${escapeHtml(s.native_id||s.id)}</span></div><div class="session-actions"><button type="button" class="secondary" data-session-attach="${escapeHtml(s.id)}" ${isAttached?'disabled':''}>${isAttached?'Attached':'Attach terminal'}</button>
 <button type="button" class="secondary" data-session-close="${escapeHtml(s.id)}" ${['queued','running','cancelling'].includes(change.automation?.status)?'disabled title="Pause automation first"':''}>Close session</button></div></div>`}).join(''):'<p class="hint">No running sessions for this step. Start a session or view past sessions in History.</p>';container.querySelectorAll('[data-session-attach]').forEach(button=>button.onclick=()=>attach(button.dataset.sessionAttach));container.querySelectorAll('[data-session-close]').forEach(button=>button.onclick=safe(()=>closeActiveSession(button)));
 renderStepAction(sessions);
 if(focused?.sessionAttach||focused?.sessionClose){
 const replacement=[...container.querySelectorAll('button')].find(button=>focused.sessionAttach?button.dataset.sessionAttach===focused.sessionAttach:button.dataset.sessionClose===focused.sessionClose);(replacement&&!replacement.disabled?replacement:$('#step-next-action')).focus({preventScroll:true});}}
function openApproval() {
 switchTab('artifacts');
 $('#approve-box').scrollIntoView?.({block:'nearest'});
 $('#approver').focus({preventScroll:true});
}
function renderApprovalVersions() {
 const panel=$('#approval-versions');
 panel.replaceChildren();
 $('#approve-box').hidden=!change.workflow.includes('planning');
 const artifacts=[['plan','Technical plan'],['test-data','Test-data table']];
 for(const [kind,label] of artifacts){
  const artifact=change.artifacts.find(item=>item.kind===kind);
  const button=document.createElement('button');
  button.type='button';
  button.className='secondary';
  const changed=change.approval?.changedArtifacts?.includes(kind);
  button.textContent=label+' · '+(artifact?.content?.trim()?'v'+artifact.version:'Missing content')+(changed?' · Changed since approval':'');
  button.onclick=()=>{
   $('#artifact-kind').value=kind;
   artifactMode(false);
   loadArtifact().catch(error=>toast(error.message));
   $('#artifact-kind').focus();
  };
  panel.append(button);
 }
 $('#approve').disabled=artifacts.some(([kind])=>!change.artifacts.find(item=>item.kind===kind)?.content?.trim());
}
function renderStepAction(sessions) {
 const definition=currentStage(), status=$('#step-next-status'), button=$('#step-next-action');
 let action;
 const targets=stage==='new-automation'?$$('#automation-scope input:checked').map(input=>input.value):[definition.role];
 const missing=stage==='debug-issue'?[]:targets.filter(role=>!change.repos.some(repo=>repo.role===role));
 if(sessions.length){
  const session=sessions.find(item=>item.id===attached)||sessions[0];
  const connected=session.id===attached&&socket?.readyState<2;
  status.textContent=activityLabel(session.activity);
  button.textContent=connected?'Open terminal':'Attach to session';
  action=()=>{
   switchTab('handoff');
   $('#handoff-settings').open=false;
   if(!connected)attach(session.id);
   $('#expand-terminal').focus();
  };
 } else if($('#launch').disabled){
  status.textContent='Initiative automation is active.';
 } else if(approvalGated(stage)&&!change.approval?.valid){
  const changed=change.approval?.changedArtifacts?.map(kind=>kind==='plan'?'technical plan':'test-data table');
  status.textContent=changed?.length?'Approval needed after changes to the '+changed.join(' and ')+'.':'Approve the technical plan and test-data table to start this step.';
  button.textContent='Review plan and test data';
  action=openApproval;
 } else if(missing.length){
  status.textContent='Configure the '+missing.join(' and ')+' checkout'+(missing.length===1?'.':'s.')+
   (stage==='new-automation'?' You can also deselect a target in the session setup.':'');
  button.textContent='Configure checkout';
  action=()=>$('#repos-button').click();
 } else {
  status.textContent='Choose an agent and review the handoff.';
  button.textContent='Set up session';
  action=()=>{
   switchTab('handoff');
   $('#handoff-settings').open=true;
   $('#provider').focus();
  };
 }
 button.hidden=!action;
 button.onclick=action||null;
}
$('#automation-scope').onchange=()=>renderActiveSessions();
$('#refresh-sessions').onclick=safe(async()=>{if(change){await refreshAgentOverview();await openChange(change.id)}});
function renderHistory(){const sessions=change.sessions.filter(x=>x.stage===stage);$('#history-list').innerHTML=sessions.length?sessions.map(x=>{const definition=boot.stages.find(s=>s.id===x.stage);return `<div class="history-item"><strong>${escapeHtml(definition?.title||x.stage)}</strong> · ${escapeHtml(x.provider)} · ${escapeHtml(x.status)} · ${new Date(x.created).toLocaleString()}<br>Session: ${escapeHtml(x.native_id||x.id)}<br>Directory: ${escapeHtml(x.cwd)}<br><button class="secondary" data-attach="${x.id}">${x.status==='running'?'Attach terminal':'View log'}</button> <button class="secondary" data-manifest="${x.id}">View handoff</button> ${x.status!=='running'&&['claude','opencode'].includes(x.provider)&&x.native_id?`<button class="secondary" data-resume="${x.id}">Resume</button>`:''}<pre id="history-${x.id}" hidden></pre></div>`}).join(''):'<p class="hint">No sessions yet for this step in this initiative.</p>';$$('[data-attach]').forEach(b=>b.onclick=safe(async()=>{const session=sessions.find(x=>x.id===b.dataset.attach);if(session.status==='running'){selectSessionStage(session);switchTab('handoff');attach(session.id)}else{const r=await fetch(`/api/sessions/${session.id}/log`);if(!r.ok)throw Error('Session log is unavailable');const p=$(`#history-${session.id}`);p.textContent=await r.text();p.hidden=false}}));$$('[data-resume]').forEach(b=>b.onclick=safe(async()=>{const session=sessions.find(x=>x.id===b.dataset.resume);selectSessionStage(session);const r=await api(`/api/sessions/${session.id}/resume`,{method:'POST',body:{}});await openChange(change.id);switchTab('handoff');attach(r.id)}));$$('[data-manifest]').forEach(b=>b.onclick=()=>{const session=sessions.find(x=>x.id===b.dataset.manifest),p=$(`#history-${session.id}`);p.textContent=JSON.stringify(JSON.parse(session.manifest),null,2);p.hidden=false})}
function switchTab(t){$$('.tabs button').forEach(b=>{b.classList.toggle('active',b.dataset.tab===t);b.setAttribute('aria-pressed',String(b.dataset.tab===t))});$$('.tab').forEach(el=>el.hidden=el.id!==t);if(t!=='handoff'&&$('#agent-terminal-panel').classList.contains('expanded'))setTerminalExpanded(false);if(t==='handoff')setTimeout(resizeAgent,50);if(t!=='shell'&&$('#shell-terminal-panel').classList.contains('expanded'))setShellExpanded(false);if(t==='shell')setTimeout(()=>resizeShell(),50)}
function updateCapture(){const s=change?.sessions.find(x=>x.id===attached);const ready=!!(s&&s.stage===stage&&s.status==='running'&&socket?.readyState===1);const pending=!!(activeCapture&&activeCapture.sessionId===attached&&ready);$('#capture').disabled=!ready||pending;$('#cancel-capture').hidden=!(boot.captureRecovery&&pending);$('#send-followup').disabled=!(ready&&stage==='discovery');$('#followup-form').hidden=stage!=='discovery';}
function detachAgent(){const old=socket;socket=null;attached=null;activeCapture=null;if(old)old.close();if(term)term.reset();$('#session-state').textContent='No session attached';$('#capture-state').textContent='';if(boot)updateCapture();if(change)renderActiveSessions();}
function attach(id){detachAgent();attached=id;term.reset();$('#session-state').textContent='Connecting';const ws=new WebSocket(`ws://${location.host}/?id=${encodeURIComponent(id)}&token=${encodeURIComponent(boot.token)}`);socket=ws;renderActiveSessions();ws.onopen=()=>{if(socket!==ws)return;$('#session-state').textContent=id===change?.automation?.engineerSessionId?'Engineer agent connected':'Connected';updateCapture();resizeAgent();if(boot.captureRecovery)restoreCapture(id)};ws.onmessage=e=>{if(socket!==ws)return;const m=JSON.parse(e.data);if(m.type==='output')term.write(m.data);if(m.type==='exit'&&m.closed){detachAgent();return;}if(m.type==='exit'){$('#session-state').textContent=`Exited (${m.code})`;openChange(change.id)}};ws.onclose=()=>{if(socket!==ws)return;$('#session-state').textContent='Disconnected';updateCapture();renderActiveSessions()};}
function sendAgent(data){if(socket?.readyState===1&&change?.sessions.some(s=>s.id===attached&&s.stage===stage&&s.status==='running'))socket.send(JSON.stringify({type:'input',data}))}
function sendShell(data){if(shellSocket?.readyState===1)shellSocket.send(JSON.stringify({type:'input',data}))}
let agentKeys={transform:d=>d},shellKeys={transform:d=>d};
function installMobileTerminals(){const syncFont=size=>{term.options.fontSize=size;shellTerm.options.fontSize=size;resizeAgent();resizeShell()};agentKeys=installMobileKeyBar({terminal:term,container:$('#agent-terminal-panel'),send:sendAgent,onFontChange:syncFont});shellKeys=installMobileKeyBar({terminal:shellTerm,container:$('#shell-terminal-panel'),send:sendShell,onFontChange:syncFont});installTouchScroll(term,$('#terminal'));installTouchScroll(shellTerm,$('#shell-terminal'));trackVisualViewport(window,()=>{if(document.body.classList.contains('terminal-open')){window.scrollTo(0,0);requestAnimationFrame(()=>{resizeAgent();resizeShell()})}})}
function resizeAgent(){if(!fit||$('#handoff').hidden||!$('#terminal').clientWidth||!$('#terminal').clientHeight)return;fit.fit();if(socket?.readyState===1)socket.send(JSON.stringify({type:'resize',cols:term.cols,rows:term.rows}));}
function setPanelExpanded(panel,button,expanded,resize,terminal){panel.classList.toggle('expanded',expanded);button.textContent=expanded?'Restore':'Expand';button.setAttribute('aria-pressed',String(expanded));document.body.classList.toggle('terminal-open',!!$('.terminal-panel.expanded'));requestAnimationFrame(()=>{resize();if(!matchMedia('(pointer:coarse)').matches)terminal.focus()});}
function setTerminalExpanded(expanded){setPanelExpanded($('#agent-terminal-panel'),$('#expand-terminal'),expanded,resizeAgent,term)}
function setShellExpanded(expanded){setPanelExpanded($('#shell-terminal-panel'),$('#expand-shell'),expanded,resizeShell,shellTerm)}
$('#terminal-theme').onchange=e=>setAgentTheme(e.target.value);
$('#expand-terminal').onclick=()=>setTerminalExpanded(!$('#agent-terminal-panel').classList.contains('expanded'));$('#expand-shell').onclick=()=>setShellExpanded(!$('#shell-terminal-panel').classList.contains('expanded'));
document.addEventListener('keydown',e=>{if(e.key!=='Escape'||e.target.closest?.('.terminal-panel .xterm'))return;if($('#agent-terminal-panel').classList.contains('expanded'))setTerminalExpanded(false);if($('#shell-terminal-panel').classList.contains('expanded'))setShellExpanded(false)});
function resizeShell(){if(!shellFit||$('#shell').hidden||!$('#shell-terminal').clientWidth||!$('#shell-terminal').clientHeight)return;shellFit.fit();if(shellSocket?.readyState===1)shellSocket.send(JSON.stringify({type:'resize',cols:shellTerm.cols,rows:shellTerm.rows}));}
function attachShell(record,changeId){if(shellSocket)shellSocket.close();shellTerm.reset();shellId=record.id;shellChange=changeId;$('#shell-path').textContent=record.role+': '+record.cwd;$('#shell-state').textContent='Connecting';$('#shell-start').disabled=true;$('#shell-stop').disabled=false;$$('#shell-role input').forEach(x=>x.disabled=true);$('#checkout-help').textContent='Stop the terminal to choose a different checkout.';const ws=new WebSocket(`ws://${location.host}/?id=${encodeURIComponent(record.id)}&token=${encodeURIComponent(boot.token)}`);shellSocket=ws;ws.onopen=()=>{if(shellSocket!==ws)return;$('#shell-state').textContent='Connected';resizeShell()};ws.onmessage=e=>{if(shellSocket!==ws)return;const m=JSON.parse(e.data);if(m.type==='output')shellTerm.write(m.data);if(m.type==='exit'){shellId=null;$('#shell-state').textContent=`Exited (${m.code})`;$('#shell-start').disabled=false;$('#shell-stop').disabled=true;$$('#shell-role input').forEach(x=>x.disabled=false);$('#checkout-help').textContent='';}};ws.onclose=()=>{if(shellSocket===ws)$('#shell-state').textContent='Disconnected'};}
async function loadShell(){if(!change)return;const id=change.id;const old=$('#shell-role input:checked')?.value;const labels={discovery:'Service discovery',service:'Service implementation',api:'API automation',ui:'UI automation'};const chosen=change.repos.some(r=>r.role===old)?old:change.repos[0]?.role;$('#shell-role').innerHTML=change.repos.length?change.repos.map(r=>`<label class="checkout-option"><input type="radio" name="shell-role" value="${escapeHtml(r.role)}" ${r.role===chosen?'checked':''}><span><strong>${escapeHtml(labels[r.role]||r.role)}</strong><small>${escapeHtml(r.path)}</small></span></label>`).join(''):'<p class="hint">No checkouts configured. Use Configure repositories to add one.</p>';const record=await api(`/api/changes/${id}/shell`);if(change?.id!==id)return;if(record){$$('#shell-role input').forEach(x=>{x.checked=x.value===record.role;x.disabled=true});$('#checkout-help').textContent='Stop the terminal to choose a different checkout.';if(shellId!==record.id||shellSocket?.readyState>1)attachShell(record,id);}else{if(shellChange!==id){if(shellSocket)shellSocket.close();shellSocket=null;shellTerm.reset();}shellId=null;shellChange=id;$('#checkout-help').textContent='';$('#shell-path').textContent='No terminal running';$('#shell-state').textContent='Disconnected';$('#shell-start').disabled=!change.repos.length;$('#shell-stop').disabled=true;}}
$('#shell-start').onclick=safe(async()=>{const id=change.id;const record=await api(`/api/changes/${id}/shell`,{method:'POST',body:{role:$('#shell-role input:checked')?.value}});if(change?.id===id)attachShell(record,id)});$('#shell-stop').onclick=safe(async()=>{await api(`/api/changes/${change.id}/shell`,{method:'DELETE'});$('#shell-stop').disabled=true;$('#shell-state').textContent='Stopping';});
async function init(){boot=await api('/api/bootstrap');updateNotificationButton();if(notificationEnabled()&&'Notification' in window&&Notification.permission==='granted')startNotifications();selected=currentStage().artifacts.slice();$('#provider').innerHTML=['codex','claude','opencode'].map(p=>`<option value="${p}" ${boot.providers[p]?'':'disabled'}>${{codex:'Codex',claude:'Claude Code',opencode:'OpenCode'}[p]}${boot.providers[p]?'':' (not installed)'}</option>`).join('');term=new Terminal({cursorBlink:true,fontFamily:'Menlo, monospace',fontSize:readFontSize(12),theme:{background:'#161b22',foreground:'#d1d9e0'}});fit=new FitAddon.FitAddon();term.loadAddon(fit);term.open($('#terminal'));setAgentTheme(savedAgentTheme());installAgentKeybindings(term,sendAgent);shellTerm=new Terminal({cursorBlink:true,fontFamily:'Menlo, monospace',fontSize:readFontSize(12),theme:{background:'#161b22',foreground:'#d1d9e0'}});shellFit=new FitAddon.FitAddon();shellTerm.loadAddon(shellFit);shellTerm.open($('#shell-terminal'));shellTerm.onData(data=>sendShell(shellKeys.transform(data)));term.onData(data=>sendAgent(agentKeys.transform(data)));window.addEventListener('resize',()=>{resizeShell();resizeAgent()});new ResizeObserver(()=>resizeAgent()).observe($('#terminal'));new ResizeObserver(()=>resizeShell()).observe($('#shell-terminal'));installMobileTerminals();installTerminalClipboard(term,$('#terminal'),()=>socket?.readyState===1&&socket);installTerminalClipboard(shellTerm,$('#shell-terminal'),()=>shellId&&shellSocket?.readyState===1&&shellSocket);await loadChanges();
  if (overviewRows.length) {
    let lastId;
    try { lastId = localStorage.getItem('open-dev-flow-last-initiative'); } catch {}
    await openChange((overviewRows.find(row => row.id === lastId) || overviewRows[0]).id);
  }
  startAgentOverview();}
async function restoreCapture(sessionId){try{const job=await api(`/api/sessions/${sessionId}/capture`);if(attached!==sessionId)return;if(job)watchCapture(job.id,change.id,sessionId);else{activeCapture=null;$('#capture-state').textContent='';updateCapture();}}catch(e){if(attached===sessionId)$('#capture-state').textContent=e.message;}}
function watchCapture(jobId,changeId,sessionId){if(activeCapture?.id===jobId)return;activeCapture={id:jobId,sessionId,changeId};$('#capture-state').textContent='Waiting for the agent to prepare artifacts…';updateCapture();const poll=async()=>{if(activeCapture?.id!==jobId)return;try{const state=await api(`/api/captures/${jobId}`);if(activeCapture?.id!==jobId)return;if(state.status==='waiting'){setTimeout(poll,2000);return;}activeCapture=null;if(state.status==='completed'){if(change?.id===changeId)await openChange(changeId);if(attached===sessionId)$('#capture-state').textContent='Artifacts saved. Review them in Shared artifacts.';toast('Artifacts saved for review');}else if(attached===sessionId){$('#capture-state').textContent=state.error||'Artifact capture failed';}updateCapture();}catch(e){if(activeCapture?.id===jobId){activeCapture=null;$('#capture-state').textContent=e.message;updateCapture()}}};setTimeout(poll,2000)}
$('#capture').onclick=safe(async()=>{if(!attached)return;const sessionId=attached,job=await api(`/api/sessions/${sessionId}/capture`,{method:'POST',body:{}});watchCapture(job.id,change.id,sessionId)});
$('#cancel-capture').onclick=safe(async()=>{if(!activeCapture)return;const job=activeCapture;await api(`/api/captures/${job.id}`,{method:'DELETE'});if(activeCapture?.id===job.id){activeCapture=null;$('#capture-state').textContent='Capture cancelled. The agent may still be working; wait until it is ready before retrying.';updateCapture()}});
$('#read-artifact').onclick=()=>artifactMode(false);$('#edit-artifact').onclick=()=>artifactMode(true);$('#followup-form').onsubmit=e=>{e.preventDefault();const question=$('#followup').value.trim();if(!question||$('#send-followup').disabled)return;socket.send(JSON.stringify({type:'input',data:question+'\r'}));$('#followup').value='';toast('Question sent to the discovery session');};
let draftWorkflow=[];
function renderInitiativeCheckouts(){
 const roles=workflowRoles(draftWorkflow.filter(item=>item.enabled).map(item=>item.id));
 $('#initiative-checkouts').hidden=!roles.length;
 for(const label of $$('#initiative-checkout-fields label')){
  const input=label.querySelector('input');
  label.hidden=input.disabled=!roles.includes(input.name);
 }
}

function renderWorkflowBuilder(){const box=$('#workflow-builder-list');box.innerHTML=draftWorkflow.map((item,i)=>{const s=boot.stages.find(x=>x.id===item.id);return `<div class="workflow-row"><label><input type="checkbox" data-workflow-check="${escapeHtml(s.id)}" ${item.enabled?'checked':''}><span><strong>${escapeHtml(s.title)}${s.custom?' <em class="custom-tag">Custom</em>':''}</strong><small>${escapeHtml(s.description)}</small></span></label><div class="workflow-order"><button type="button" data-move="up" data-index="${i}" ${i===0?'disabled':''} aria-label="Move ${escapeHtml(s.title)} up">↑</button><button type="button" data-move="down" data-index="${i}" ${i===draftWorkflow.length-1?'disabled':''} aria-label="Move ${escapeHtml(s.title)} down">↓</button></div></div>`}).join('');$$('[data-workflow-check]').forEach(el=>el.onchange=()=>{draftWorkflow.find(x=>x.id===el.dataset.workflowCheck).enabled=el.checked;renderInitiativeCheckouts()});$$('[data-move]').forEach(el=>el.onclick=()=>{const i=Number(el.dataset.index),j=i+(el.dataset.move==='up'?-1:1);[draftWorkflow[i],draftWorkflow[j]]=[draftWorkflow[j],draftWorkflow[i]];renderWorkflowBuilder()});}
function renderAddStepPositions(){const choice=$('#add-step-choice').value,position=$('#add-step-position'),previous=position.value;position.innerHTML=change.workflow.map((id,i)=>`<option value="${i}">Before ${escapeHtml(boot.stages.find(s=>s.id===id)?.title||id)}</option>`).join('')+`<option value="${change.workflow.length}">At the end</option>`;const planIndex=change.workflow.indexOf('planning');position.value=choice==='codacy-issues'&&planIndex>=0?String(planIndex):(previous!==''&&Number(previous)<=change.workflow.length?previous:String(change.workflow.length));}
$('#add-step').onclick=safe(async()=>{if(!boot.workflowStepInsertion){toast('Restart the workspace server to add a workflow step.');return;}await refreshWorkflowDefinitions();const available=boot.stages.filter(s=>!change.workflow.includes(s.id));$('#add-step-choice').innerHTML=available.map(s=>`<option value="${escapeHtml(s.id)}">${escapeHtml(s.title)}${s.custom?' (custom)':''}</option>`).join('');$('#add-step-save').disabled=!available.length;$('#add-step-position').disabled=!available.length;if(!available.length){toast('All available workflow steps are already in this initiative. Create a custom step from the Custom steps page.');return;}$('#add-step-position').value='';renderAddStepPositions();$('#add-step-dialog').showModal()});
$('#add-step-choice').onchange=renderAddStepPositions;
$('#add-step-form').onsubmit=safe(async e=>{e.preventDefault();const changeId=change.id,step=$('#add-step-choice').value,position=Number($('#add-step-position').value),expectedWorkflow=change.workflow.slice();await api(`/api/changes/${changeId}/workflow/steps`,{method:'POST',body:{stage:step,position,expectedWorkflow}});$('#add-step-dialog').close();if(change?.id===changeId){await openChange(changeId);toast('Workflow step added')}});
$('#new-change').onclick=$('#empty-new').onclick=safe(async()=>{if(!boot.workflowCustomization){toast('Restart the workspace server to create a customized initiative.');return;}await refreshWorkflowDefinitions();draftWorkflow=boot.stages.map(s=>({id:s.id,enabled:s.defaultEnabled!==false}));const fields=$('#initiative-checkout-fields');if(!fields.children.length){for(const role of boot.roles)fields.append($('#repo-form').elements[role].closest('label').cloneNode(true));}$('#workflow-error').textContent='';renderWorkflowBuilder();renderInitiativeCheckouts();$('#change-dialog').showModal()});$$('.cancel').forEach(b=>b.onclick=()=>b.closest('dialog').close());$('#change-form').onsubmit=safe(async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));const repositories={};for(const role of boot.roles){if(d[role]?.trim())repositories[role]=d[role].trim();delete d[role];}const error=$('#workflow-error');error.textContent='';let c;try{c=await api('/api/changes',{method:'POST',body:{...d,repositories,workflow:draftWorkflow.filter(x=>x.enabled).map(x=>x.id)}})}catch(failure){error.textContent=failure.message;return;}e.target.reset();$('#change-dialog').close();stage=draftWorkflow.find(x=>x.enabled)?.id||'discovery';selected=currentStage().artifacts.slice();await openChange(c.id)});$('#repos-button').onclick=()=>{const relevant=workflowRoles();for(const role of boot.roles){const input=$('#repo-form').elements[role];input.closest('label').hidden=!relevant.includes(role);input.value=change.repos.find(x=>x.role===role)?.path||'';}$('#repo-dialog').showModal()};$('#repo-form').onsubmit=safe(async e=>{e.preventDefault();for(const role of workflowRoles()){const p=e.target.elements[role].value.trim();if(p)await api(`/api/changes/${change.id}/repos/${role}`,{method:'PUT',body:{path:p}})}$('#repo-dialog').close();await openChange(change.id);toast('Repositories saved')});$$('.tabs button').forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));$('#provider').onchange=()=>{$('#manifest').hidden=true;};$('#artifact-kind').onchange=loadArtifact;$('#save-artifact').onclick=safe(async()=>{await api(`/api/changes/${change.id}/artifacts/${$('#artifact-kind').value}`,{method:'PUT',body:{content:$('#artifact-content').value}});const kind=$('#artifact-kind').value;await openChange(change.id);$('#artifact-kind').value=kind;await loadArtifact();toast('Artifact saved')});$('#approve').onclick=safe(async()=>{await api(`/api/changes/${change.id}/approve`,{method:'POST',body:{approver:$('#approver').value}});await openChange(change.id);toast('Plan and test data approved')});$('#status').onchange=safe(async()=>{
 const id=change.id;
 await api(`/api/changes/${id}/stages/${stage}`,{method:'PUT',body:{status:$('#status').value}});
 if(change?.id===id)await openChange(id);
});
for(const action of ['start','pause','resume','disable']){
 const button=$('#automation-'+action);
 if(button)button.onclick=safe(async()=>{
  const current=change;
  const state=await api(`/api/changes/${current.id}/automation`,{method:'POST',body:{action,provider:$('#automation-provider').value}});
  if(change===current){change.automation={...state,sessionId:null};renderAutomation();renderWorkflowStages();}
 });
}
async function pollAutomation(){
 const current=change;
 try{
  if(!current?.automation||current.automation.status==='off')return;
  const prior=current.automation;
  const updated=await api(`/api/changes/${current.id}`);
  if(change!==current||current.automation!==prior)return;
  const changed=JSON.stringify(current.automation)!==JSON.stringify(updated.automation)||
   JSON.stringify(current.stages)!==JSON.stringify(updated.stages);
  if(!changed)return;
  const editor=$('#artifact-content');
  const clean=editor.value===editor.defaultValue;
  current.automation=updated.automation;
  current.stages=updated.stages;
  current.artifacts=updated.artifacts;
  current.sessions=updated.sessions;
  current.approval=updated.approval;
  if((!attached || attached!==updated.automation.engineerSessionId) && updated.automation.status==='running' && updated.automation.sessionId && updated.automation.sessionId!==prior.sessionId){
   stage=updated.automation.stage;
   selected=currentStage().artifacts.slice();
   render();
   switchTab('handoff');
   attach(updated.automation.sessionId);
  }
  renderAutomation();
  renderWorkflowStages();
  renderApprovalVersions();
  renderActiveSessions();
  $('#status').value=current.stages.find(s=>s.stage===stage)?.status||'not started';
  if(clean)await loadArtifact({preserveDraft:true});
 }catch{}finally{setTimeout(pollAutomation,2000);}
}
setTimeout(pollAutomation,2000);
$('#preview').onclick=safe(async()=>{if(stage==='implementation-review'&&!boot.explicitPrReview)throw Error('Restart the workspace server to use PR link review.');selected=selectedValues();const m=await api(`/api/changes/${change.id}/preview`,{method:'POST',body:{stage,selected,provider:$('#provider').value,prUrls:reviewUrls(),targets:stage==='new-automation'?$$('#automation-scope input:checked').map(x=>x.value):undefined}});$('#manifest').textContent=JSON.stringify(m,null,2);$('#manifest').hidden=false});$('#launch').onclick=safe(async()=>{if(stage==='implementation-review'&&!boot.explicitPrReview)throw Error('Restart the workspace server to use PR link review.');selected=selectedValues();const s=await api(`/api/changes/${change.id}/sessions`,{method:'POST',body:{stage,selected,provider:$('#provider').value,prUrls:reviewUrls(),targets:stage==='new-automation'?$$('#automation-scope input:checked').map(x=>x.value):undefined}});void window.trackStageStarted?.();await openChange(change.id);$('#handoff-settings').open=false;attach(s.id);if(s.captureId)watchCapture(s.captureId,change.id,s.id)});init().catch(e=>toast(e.message));

let pendingHandoff=null;
$('#export-handoff').onclick=()=>{const options=change.sessions.filter(s=>s.provider==='opencode'&&s.native_id&&s.status!=='running');$('#export-session').innerHTML='<option value="">Do not include a conversation</option>'+options.map(s=>`<option value="${escapeHtml(s.id)}">${escapeHtml(s.stage)} — ${escapeHtml(s.created)}</option>`).join('');$('#export-handoff-form').elements.note.value=change.handoff_note||'';$('#export-handoff-dialog').showModal()};
$('#export-handoff-form').onsubmit=safe(async e=>{e.preventDefault();const data=new FormData(e.target),handoff=await api(`/api/changes/${change.id}/export`,{method:'POST',body:{note:data.get('note'),sessionId:data.get('sessionId')}});const blob=new Blob([JSON.stringify(handoff,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='initiative-handoff.json';a.click();URL.revokeObjectURL(url);$('#export-handoff-dialog').close();toast('Handoff downloaded')});
$('#import-handoff').onclick=()=>{pendingHandoff=null;$('#handoff-file').value='';$('#handoff-preview').textContent='';$('#handoff-repos').textContent='';$('#handoff-import-submit').disabled=true;$('#import-handoff-dialog').showModal()};
$('#handoff-file').onchange=safe(async e=>{pendingHandoff=null;$('#handoff-import-submit').disabled=true;$('#handoff-preview').textContent='';$('#handoff-repos').textContent='';const file=e.target.files[0];if(!file)return;if(file.size>15*1024*1024)throw Error('Handoff exceeds 15 MB');let handoff;try{handoff=JSON.parse(await file.text())}catch{throw Error('The handoff is not valid JSON')}const summary=await api('/api/handoffs/preview',{method:'POST',body:{handoff}});pendingHandoff=handoff;$('#handoff-preview').textContent=`${summary.title} · ${summary.workflow.length} steps · ${summary.artifactCount} artifact versions · ${summary.session?'OpenCode conversation included':'No conversation included'}${summary.note?'\nHandoff note: '+summary.note:''}`;$('#handoff-repos').innerHTML=summary.roles.map(role=>`<label>${escapeHtml(role)} checkout<input data-handoff-role="${escapeHtml(role)}" placeholder="/absolute/path/to/checkout"></label>`).join('');$('#handoff-import-submit').disabled=false});
$('#import-handoff-form').onsubmit=safe(async e=>{e.preventDefault();if(!pendingHandoff)return;const repos=Object.fromEntries($$('[data-handoff-role]').map(el=>[el.dataset.handoffRole,el.value.trim()]).filter(([,p])=>p));const result=await api('/api/handoffs/import',{method:'POST',body:{handoff:pendingHandoff,repos}});$('#import-handoff-dialog').close();await openChange(result.id);toast(result.warning||'Initiative imported')});
