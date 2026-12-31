'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pr-sessions-')),bin=path.join(tmp,'bin'),workspace=path.join(tmp,'workspace');fs.mkdirSync(bin);fs.mkdirSync(workspace);
fs.writeFileSync(path.join(bin,'claude'),'#!/bin/sh\npwd\nprintf \"%s\\n\" \"$2\"\nread input\n',{mode:0o755});const skill=path.join(tmp,'SKILL.md');fs.writeFileSync(skill,'Test review guidance');
process.env.WORKFLOW_DATA_DIR=path.join(tmp,'data');process.env.OPEN_DEV_FLOW_REVIEW_WORKSPACE=workspace;process.env.OPEN_DEV_FLOW_AUTO_REVIEW_SKILL=skill;process.env.OPEN_DEV_FLOW_CODE_REVIEW_SKILL=skill;process.env.PATH=bin+path.delimiter+process.env.PATH;
const {server}=require('../server');
test('starts independent reviews in the configured workspace and rejects duplicates',async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;async function api(url,method='GET',body,token=''){const r=await fetch(base+url,{method,headers:{'content-type':'application/json','x-workflow-token':token},body:body&&JSON.stringify(body)});return {status:r.status,data:await r.json()};}const token=(await api('/api/bootstrap')).data.token,one='https://github.com/bfi-finance/repo/pull/1',two='https://github.com/bfi-finance/repo/pull/2';const a=await api('/api/pull-requests/session','POST',{url:one},token),b=await api('/api/pull-requests/session','POST',{url:two},token);assert.equal(a.status,200);assert.equal(b.status,200);assert.notEqual(a.data.id,b.data.id);assert.equal((await api('/api/pull-requests/session','POST',{url:one+'/'},token)).status,400);assert.equal((await api('/api/pull-requests/session')).data.length,2);const {WebSocket}=require('ws'),ws=new WebSocket(base.replace('http','ws')+`/?id=${a.data.id}&token=${token}`,{headers:{origin:base}});await new Promise((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error('Expected workspace and slash command in terminal output')),5000);ws.on('message',raw=>{output+=JSON.parse(raw).data||'';if(output.includes(workspace)&&output.includes('Review only this pull request: '+one)){clearTimeout(timer);ws.close();resolve();}});ws.on('error',reject);});await api(`/api/pull-requests/session/${a.data.id}`,'DELETE',undefined,token);await api(`/api/pull-requests/session/${b.data.id}`,'DELETE',undefined,token);});
test('Claude reviews always run the code-review skill and still need the installed skill files',async()=>{
 const {WebSocket}=require('ws'),base=`http://127.0.0.1:${server.address().port}`;
 const token=(await (await fetch(base+'/api/bootstrap')).json()).token;
 const api=async(url,method,body)=>{const r=await fetch(base+url,{method,headers:{'content-type':'application/json','x-workflow-token':token},body:body&&JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 async function output(url){
  const started=await api('/api/pull-requests/session','POST',{url});assert.equal(started.status,200,JSON.stringify(started.data));
  const ws=new WebSocket(base.replace('http','ws')+`/?id=${started.data.id}&token=${token}`,{headers:{origin:base}});
  try{return await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('Incomplete prompt: '+text)),5000);
   ws.on('message',raw=>{text+=JSON.parse(raw).data||'';if(text.includes('claim the review was completed.')){clearTimeout(timer);setTimeout(()=>resolve(text),200);}});ws.on('error',reject);});
  }finally{ws.close();await api(`/api/pull-requests/session/${started.data.id}`,'DELETE');}
 }
 const required=/Required minimum review: use the Skill tool to run Claude Code's `code-review` skill/;
 const withFiles=await output('https://github.com/bfi-finance/repo/pull/3');assert.match(withFiles,required);assert.match(withFiles,/Test review guidance/);
 const home=process.env.HOME;
 try{
  delete process.env.OPEN_DEV_FLOW_AUTO_REVIEW_SKILL;delete process.env.OPEN_DEV_FLOW_CODE_REVIEW_SKILL;process.env.HOME=path.join(tmp,'empty-home');
  const missing=await api('/api/pull-requests/session','POST',{url:'https://github.com/bfi-finance/repo/pull/4'});assert.equal(missing.status,400);assert.match(missing.data.error,/auto-review-pr skill is unavailable/);
 }finally{process.env.OPEN_DEV_FLOW_AUTO_REVIEW_SKILL=skill;process.env.OPEN_DEV_FLOW_CODE_REVIEW_SKILL=skill;process.env.HOME=home;}
});
after(()=>{server.close();fs.rmSync(tmp,{recursive:true,force:true});});
