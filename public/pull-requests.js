'use strict';
const $=s=>document.querySelector(s);let token;
const sessions=new Map(), cards=new Map(), panels=new Map();let refreshPending=false, activeFilter='needs-review', previousQueue=null;
async function api(url,method='GET',body){const r=await fetch(url,{method,headers:{'Content-Type':'application/json','x-workflow-token':token||''},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d;}
function element(tag,text,className){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
function key(url){return url.replace(/\/$/,'').toLowerCase();}
function updateReviewButton(card,k){
 const button=card.querySelector('.review-button');
 const running=sessions.has(k);
 button.textContent=running?'Open session':'Review';
 button.disabled=!running&&($('#review-agent').disabled||card.dataset.draft==='true'||(card.dataset.newCommits!=='true'&&['CHANGES_REQUESTED','COMMENTED','APPROVED'].includes(card.dataset.reviewState)));
}
function reviewCategory(card,k){if(sessions.has(k))return 'in-progress';if(card.dataset.draft==='true')return 'draft';if(card.dataset.newCommits==='true'||!['CHANGES_REQUESTED','COMMENTED','APPROVED'].includes(card.dataset.reviewState))return 'needs-review';return 'reviewed';}
function updateNotificationControl(){const button=$('#notification-toggle');if(!('Notification' in window)){button.disabled=true;button.textContent='Notifications unavailable';}else if(Notification.permission==='granted'){button.disabled=true;button.textContent='Notifications enabled';}else if(Notification.permission==='denied'){button.disabled=true;button.textContent='Notifications blocked';}else{button.disabled=false;button.textContent='Enable notifications';}}
function notifyNewReviews(items){const current=new Set(items.filter(pr=>!pr.draft&&(pr.newCommits===true||!['CHANGES_REQUESTED','COMMENTED','APPROVED'].includes(pr.review?.state))).map(pr=>key(pr.url)));if(previousQueue&&'Notification' in window&&Notification.permission==='granted'){for(const pr of items){const k=key(pr.url);if(current.has(k)&&!previousQueue.has(k)&&!sessions.has(k)){try{const notification=new Notification('Pull request ready for review',{body:`${pr.repository} #${pr.number}: ${pr.title}`,tag:`review-${k}`});notification.onclick=()=>{window.focus();notification.close();};}catch(e){console.warn('Unable to show review notification',e);}}}}previousQueue=current;}
function applyFilters(){const search=$('#pr-search').value.trim().toLowerCase(),counts={all:0,'needs-review':0,'in-progress':0,reviewed:0,draft:0};let visible=0;for(const [k,card] of cards){const category=reviewCategory(card,k),flags=card.querySelector('.pr-flags');let badge=flags.querySelector('.ready-for-review');if(category==='needs-review'&&!badge){badge=element('span','Ready to review','ready-for-review');flags.prepend(badge);}else if(category!=='needs-review'&&badge)badge.remove();const matches=!search||card.dataset.search.includes(search);if(matches){counts.all++;counts[category]++;}card.hidden=!matches||(activeFilter!=='all'&&category!==activeFilter);if(!card.hidden)visible++;}for(const button of document.querySelectorAll('.filter-button')){button.setAttribute('aria-pressed',String(button.dataset.filter===activeFilter));button.querySelector('span').textContent=counts[button.dataset.filter];}$('#filter-status').textContent=visible?`Showing ${visible} pull request${visible===1?'':'s'}.`:'No pull requests match these filters.';}
function resize(session){if(!session.restored||!session.panel.isConnected||session.panel.hidden)return;session.fit.fit();if(session.socket.readyState===WebSocket.OPEN)session.socket.send(JSON.stringify({type:'resize',cols:session.term.cols,rows:session.term.rows}));}
let selectedReview=null, queueScroll=0, returnTarget=null;
const detail=$('.pr-detail'), back=$('#back-to-queue'), queue=$('.pr-queue');
function showReview(k, trigger) {
 if(!selectedReview)queueScroll=window.scrollY;
 selectedReview=k;
 returnTarget=trigger;
 for(const [id,panel] of panels)panel.hidden=id!==k;
 for(const [id,card] of cards)card.classList.toggle('selected',id===k);
 detail.closest('.pr-layout').classList.add('has-review');
 $('#review-empty').hidden=true;
 back.hidden=false;
 back.focus();
 const session=sessions.get(k);
 if(session)resize(session);
}
back.onclick=()=>{
 selectedReview=null;
 for(const panel of panels.values())panel.hidden=true;
 for(const card of cards.values())card.classList.remove('selected');
 detail.closest('.pr-layout').classList.remove('has-review');
 $('#review-empty').hidden=false;
 back.hidden=true;
 const target=returnTarget?.closest('[hidden]')||returnTarget?.disabled?null:returnTarget;
 (target?.isConnected?target:queue.querySelector('[aria-pressed="true"]'))?.focus({preventScroll:true});
 window.scrollTo?.(0,queueScroll);
};
function attach(data){const k=key(data.url);if(sessions.has(k))return;const card=cards.get(k);if(!card)return;
 const panel=element('section',undefined,'review-panel'),head=element('div',undefined,'review-heading'),title=element('h3',`${({claude:'Claude Code',codex:'Codex',opencode:'OpenCode'}[data.provider]||'Agent')} review`),status=element('p','Review running'),stop=element('button','Stop review','secondary'),terminal=element('div',undefined,'review-terminal');stop.type='button';status.setAttribute('role','status');head.append(title,stop);panel.append(element('h2',card.querySelector('h2').textContent),head,status,element('p','The review skill can publish comments and approvals on GitHub. Interact with the agent below.','hint'),terminal);panel.hidden=true;panels.set(k,panel);$('#review-sessions').append(panel);
 const term=new Terminal({cursorBlink:true,fontFamily:'Menlo, monospace',fontSize:12,theme:{background:'#161b22',foreground:'#d1d9e0'}}),fit=new FitAddon.FitAddon();term.loadAddon(fit);term.open(terminal);
 const socket=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/?id=${encodeURIComponent(data.id)}&token=${encodeURIComponent(token)}`),session={...data,panel,term,fit,socket};sessions.set(k,session);const toolbar=installTerminalClipboard(term,terminal,()=>sessions.get(k)===session&&socket.readyState===WebSocket.OPEN&&socket);installTerminalSearch(term,terminal,toolbar);updateReviewButton(card,k);applyFilters();
 const send=input=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'input',data:input}));};installAgentKeybindings(term,send);term.onData(send);
 socket.onmessage=e=>{
  const m=JSON.parse(e.data);
  if(m.type==='output'){
   if(m.cols&&m.rows){
    term.resize(m.cols,m.rows);
    term.write(m.data,()=>{session.restored=true;resize(session)});
   }else term.write(m.data);
  }
  if(m.type==='activity'){if(m.state==='ready'){status.textContent='The agent is ready for input. Check the terminal for the review result.';stop.textContent='Close session';load();}else if(m.state==='working'||(m.state==='unknown'&&stop.textContent==='Close session')){status.textContent='Review running';stop.textContent='Stop review';}else if(m.state==='attention'){status.textContent='The agent needs your input.';stop.textContent='Stop review';}}if(m.type==='exit'){sessions.delete(k);applyFilters();stop.disabled=true;status.textContent=`Review ended (exit code ${m.code}).`;updateReviewButton(card,k);load();}};
 stop.onclick=async()=>{try{await api(`/api/pull-requests/session/${encodeURIComponent(data.id)}`,'DELETE');stop.disabled=true;}catch(e){status.textContent=e.message;}};resize(session);
}
function renderCard(pr){const k=key(pr.url);let card=cards.get(k);if(!card){card=element('article',undefined,'pr-card');const row=element('div',undefined,'pr-row'),info=element('div'),heading=element('h2'),link=element('a',pr.title),meta=element('div',undefined,'pr-meta'),flags=element('div',undefined,'pr-flags'),review=element('button','Review','review-button');link.href=pr.url;link.target='_blank';link.rel='noopener noreferrer';heading.append(link);info.append(heading,meta,flags);row.append(info,review);card.append(row);cards.set(k,card);review.onclick=async()=>{if(sessions.has(k)){showReview(k,review);return;}review.disabled=true;try{const session=await api('/api/pull-requests/session','POST',{url:pr.url,provider:$('#review-agent').value});void window.trackStageStarted?.('pull_requests');panels.get(k)?.remove();attach({...session,url:pr.url});showReview(k,review);}catch(e){$('#status').textContent=e.message;}finally{updateReviewButton(card,k);}};}
 card.dataset.search=[pr.title,pr.repository,pr.author,pr.number,`#${pr.number}`].join(' ').toLowerCase();card.dataset.draft=String(pr.draft);card.dataset.reviewState=pr.review?.state||'';card.dataset.newCommits=String(pr.newCommits===true);card.querySelector('h2 a').textContent=pr.title;card.querySelector('.pr-meta').textContent=`${pr.repository} #${pr.number} · ${pr.author}`;const flags=card.querySelector('.pr-flags');flags.replaceChildren();flags.append(element('span',pr.review?({APPROVED:'Approved',CHANGES_REQUESTED:'Changes requested',COMMENTED:'Commented',DISMISSED:'Review dismissed'}[pr.review.state]||pr.review.state):'Not reviewed'));if(pr.newCommits===true)flags.append(element('span','New commits since your review','changed'));else if(pr.newCommits===false)flags.append(element('span','No new commits'));else if(pr.review)flags.append(element('span','Reviewed commit unavailable','changed'));if(pr.draft)flags.append(element('span','Draft'));updateReviewButton(card,k);return card;
}
async function load(){const button=$('#refresh');if(button.disabled){refreshPending=true;return;}button.disabled=true;$('#status').textContent='Loading pull requests…';try{const data=await api('/api/pull-requests');$('#status').textContent=data.items.length?`${data.items.length} open pull requests for ${data.login}`:`No open pull requests found for ${data.login}.`;notifyNewReviews(data.items);const seen=new Set();for(const pr of data.items){const k=key(pr.url);seen.add(k);const card=renderCard(pr);if(!card.isConnected)$('#list').append(card);}for(const [k,card] of cards)if(!seen.has(k)&&!sessions.has(k)){card.remove();cards.delete(k);if(k!==selectedReview){panels.get(k)?.remove();panels.delete(k);}}else if(!seen.has(k))$('#list').append(card);applyFilters();}catch(e){$('#status').textContent=e.message;}finally{button.disabled=false;if(refreshPending){refreshPending=false;load();}}}
for(const button of document.querySelectorAll('.filter-button'))button.onclick=()=>{activeFilter=button.dataset.filter;applyFilters();};$('#pr-search').oninput=applyFilters;$('#notification-toggle').onclick=async()=>{try{await Notification.requestPermission();}catch(e){$('#status').textContent='Unable to enable browser notifications.';}updateNotificationControl();};updateNotificationControl();$('#refresh').onclick=load;setInterval(load,60000);window.addEventListener('resize',()=>{for(const session of sessions.values())resize(session);});
(async()=>{try{const boot=await api('/api/bootstrap');token=boot.token;const selector=$('#review-agent');for(const option of selector.options)option.disabled=!boot.providers?.[option.value];const available=[...selector.options].find(option=>!option.disabled);if(available)selector.value=available.value;else selector.disabled=true;const running=await api('/api/pull-requests/session');await load();for(const session of running){if(!cards.has(key(session.url))){const parts=new URL(session.url).pathname.split('/');$('#list').append(renderCard({url:session.url,title:`${parts[2]} #${parts[4]}`,repository:`${parts[1]}/${parts[2]}`,number:parts[4],author:'Review in progress',draft:false}));}attach(session);}}catch(e){$('#status').textContent=e.message;}})();
