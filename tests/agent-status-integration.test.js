'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'agent-status-'));
const bin=path.join(tmp,'bin');fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin,'codex'),String.raw`#!/bin/sh
if [ "$FAKE_AGENT_MODE" = ready ]; then
  printf 'Working... esc to interrupt\n'
  read input
  printf '\033[2J\033[H›\n75%% context left\n'
  read input
else
  printf 'Allow command?\nPress enter to confirm or esc to cancel\n'
  read input
fi
`,{mode:0o755});
process.env.WORKFLOW_DATA_DIR=tmp;process.env.PATH=bin+path.delimiter+process.env.PATH;
const {server}=require('../server');
test('live agent status and attention events are visible across initiatives',async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 async function api(url,method='GET',body,token=''){const r=await fetch(base+url,{method,headers:{'content-type':'application/json','x-workflow-token':token},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()}}
 const token=(await api('/api/bootstrap')).data.token;
 const id=(await api('/api/changes','POST',{title:'Attention fixture',workflow:['debug-issue']},token)).data.id;
 const cursor=(await api('/api/agent-events')).data.cursor;
 const started=await api(`/api/changes/${id}/sessions`,'POST',{stage:'debug-issue',provider:'codex'},token);assert.equal(started.status,200);
 let status;
 for(let i=0;i<100;i++){status=(await api('/api/agent-status')).data;if(status.sessions.some(s=>s.id===started.data.id&&s.activity==='attention'))break;await new Promise(r=>setTimeout(r,50))}
 assert.ok(status.sessions.some(s=>s.id===started.data.id&&s.change_id===id&&s.activity==='attention'));
 const events=(await api('/api/agent-events?after='+cursor)).data.events;assert.ok(events.some(e=>e.sessionId===started.data.id&&e.changeId===id&&e.type==='agent-attention'));
 const {WebSocket}=require('ws'),ws=new WebSocket(base.replace('http','ws')+`/?id=${started.data.id}&token=${token}`,{headers:{origin:base}});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('session did not exit')),5000);ws.on('open',()=>ws.send(JSON.stringify({type:'input',data:'done\r'})));ws.on('message',raw=>{if(JSON.parse(raw).type==='exit'){clearTimeout(timer);ws.close();resolve()}});ws.on('error',reject)});
});
test('working-to-ready emits a ready notification without ending the session',async()=>{
 const base=`http://127.0.0.1:${server.address().port}`;
 async function api(url,method='GET',body,token=''){const r=await fetch(base+url,{method,headers:{'content-type':'application/json','x-workflow-token':token},body:body===undefined?undefined:JSON.stringify(body)});return r.json()}
 const token=(await api('/api/bootstrap')).token;
 const id=(await api('/api/changes','POST',{title:'Ready fixture',workflow:['debug-issue']},token)).id;
 const cursor=(await api('/api/agent-events')).cursor;process.env.FAKE_AGENT_MODE='ready';
 const started=await api(`/api/changes/${id}/sessions`,'POST',{stage:'debug-issue',provider:'codex'},token);delete process.env.FAKE_AGENT_MODE;
 const {WebSocket}=require('ws'),ws=new WebSocket(base.replace('http','ws')+`/?id=${started.id}&token=${token}`,{headers:{origin:base}});
 await new Promise((resolve,reject)=>{ws.on('open',resolve);ws.on('error',reject)});
 let status;for(let i=0;i<100;i++){status=await api('/api/agent-status');if(status.sessions.some(s=>s.id===started.id&&s.activity==='working'))break;await new Promise(r=>setTimeout(r,50))}
 assert.ok(status.sessions.some(s=>s.id===started.id&&s.activity==='working'));
 ws.send(JSON.stringify({type:'input',data:'next\r'}));
 let events;for(let i=0;i<100;i++){events=(await api('/api/agent-events?after='+cursor)).events;if(events.some(e=>e.sessionId===started.id&&e.type==='agent-ready'))break;await new Promise(r=>setTimeout(r,50))}
 assert.ok(events.some(e=>e.sessionId===started.id&&e.type==='agent-ready'));
 assert.ok((await api('/api/agent-status')).sessions.some(s=>s.id===started.id&&s.activity==='ready'));
 assert.deepEqual(await api('/api/sessions/'+started.id,'DELETE',undefined,token),{ok:true});
 ws.close();
 assert.ok(!(await api('/api/agent-status')).sessions.some(s=>s.id===started.id));
 const saved=await api('/api/changes/'+id);
 assert.equal(saved.sessions.find(s=>s.id===started.id).status,'closed');
 assert.equal(saved.stages.find(s=>s.stage==='debug-issue').status,'in progress');
});
after(()=>{server.close();fs.rmSync(tmp,{recursive:true,force:true})});
