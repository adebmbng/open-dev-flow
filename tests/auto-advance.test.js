'use strict';
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(root, '.auto-advance-test-'));
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh
printf '%s\\n' "$@" >> "$FIXTURE_ARGS"
echo "Stage completed successfully"
case "$*" in
  *fixture-failure*) exit 1 ;;
  *fixture-permission*|*fixture-target-running*"Develop an engineer-approved technical plan"*) echo "Allow this command?"; while [ ! -f "$FIXTURE_ARGS.release" ]; do sleep 0.05; done ;;
esac
exit 0
`, {mode:0o755});

// Drive the real Node HTTP parser and Express routes without opening a network socket.
const childScript=`
 const {Duplex}=require('node:stream');
 const {server}=require('./server');
 process.on('message',({raw})=>{
  let output='';
  const socket=new Duplex({
   read(){},
   write(chunk,encoding,done){output+=chunk.toString();done();}
  });
  socket.destroySoon=()=>socket.end();
  socket.on('finish',()=>{process.send(output);socket.destroy();});
  server.emit('connection',socket);
  socket.emit('data',Buffer.from(raw));
 });
`;
let child, token;
async function startServer(){
 child=spawn(process.execPath,['-e',childScript],{cwd:root,env:{
  PATH:bin+path.delimiter+process.env.PATH, HOST:'127.0.0.1',
  WORKFLOW_DATA_DIR:dir, FIXTURE_ARGS:path.join(dir,'args')
 },stdio:['ignore','ignore','inherit','ipc']});
 token=(await request('/api/bootstrap')).token;
}
async function stopServer(){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 const exited=once(child,'exit');
 child.kill();
 await exited;
}
async function request(url,method='GET',body,status=200){
 const content=body===undefined?'':JSON.stringify(body);
 const raw=[`${method} ${url} HTTP/1.1`,'Host: 127.0.0.1','Connection: close',
  'Content-Type: application/json',`Content-Length: ${Buffer.byteLength(content)}`,
  `X-Workflow-Token: ${token||''}`,'',''].join('\r\n')+content;
 const output=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{cleanup();reject(Error('No HTTP response for '+url));},5000);
  function cleanup(){clearTimeout(timer);child.off('message',onMessage);child.off('exit',onExit);}
  function onExit(code){cleanup();reject(Error('Server exited: '+code));}
  function onMessage(message){cleanup();resolve(message);}
  child.once('message',onMessage);
  child.once('exit',onExit);
 });
 child.send({raw});
 const reply=await output;
 const separator=reply.indexOf('\r\n\r\n');
 const payload=reply.slice(separator+4);
 assert.equal(Number(reply.split(' ')[1]),status,payload);
 return url==='/'?payload:JSON.parse(payload);
}
async function initiative({title='fixture',workflow=['discovery','planning'],service=true}={}){
 const {id}=await request('/api/changes','POST',{title,workflow});
 const url='/api/changes/'+id;
 await request(url+'/repos/discovery','PUT',{path:dir});
 if(service)await request(url+'/repos/service','PUT',{path:dir});
 return url;
}
const artifact=(url,kind,content='Engineer reviewed evidence')=>request(url+'/artifacts/'+kind,'PUT',{content});
const launch=(url,stage,autoAdvance)=>request(url+'/sessions','POST',{stage,provider:'codex',autoAdvance});
const complete=(url,stage,sessionId,status=200)=>request(url+'/stages/'+stage,'PUT',{status:'completed',sessionId},status);
async function ended(url,id,status){
 for(let i=0;i<100;i++){
  const session=(await request(url)).sessions.find(s=>s.id===id);
  if(session.status!=='running'){assert.equal(session.status,status);return;}
  await delay(20);
 }
 assert.fail('Fixture session did not exit');
}
const plans=async url=>(await request(url)).sessions.filter(s=>s.stage==='planning');

before(startServer);
after(async()=>{await stopServer();fs.rmSync(dir,{recursive:true,force:true});});

test('default is manual, and terminal exit or success text alone never advances',async()=>{
 assert.match(await request('/'),/id="auto-advance"/);
 for(const optIn of [undefined,true]){
  const url=await initiative();
  const {id}=await launch(url,'discovery',optIn);
  await artifact(url,'discovery');
  await ended(url,id,'exited');
  assert.deepEqual(await plans(url),[]);
  if(!optIn){
   assert.deepEqual(await complete(url,'discovery',id),{ok:true});
   assert.deepEqual(await plans(url),[]);
  }
 }
});

test('confirmed success launches just one restricted planning session',async()=>{
 const url=await initiative();
 const {id}=await launch(url,'discovery',true);
 await artifact(url,'discovery');
 await ended(url,id,'exited');
 await complete(url,'discovery','stale-session',409);
 const {autoAdvance:advanced}=await complete(url,'discovery',id);
 assert.deepEqual(await complete(url,'discovery',id),{ok:true});
 const [plan]=await plans(url);
 assert.equal(advanced.id,plan.id);
 assert.equal((await plans(url)).length,1);
 assert.equal(JSON.parse(plan.manifest).automatic,true);
 await ended(url,plan.id,'exited');
 const args=fs.readFileSync(path.join(dir,'args'),'utf8');
 assert.match(args,/--sandbox\nread-only\n--ask-for-approval\non-request\n-c\napproval_reviewer="user"\n--\n/);
 assert.doesNotMatch(args,/dangerously|full-access|approve-for-me/);
 await request(url+'/stages/discovery','PUT',{status:'in progress'});
 await complete(url,'discovery',id);
 assert.equal((await plans(url)).length,1);
});

test('failed or still-running source, stale output, missing checkout and attempted target pause',async()=>{
 for(const scenario of [
  {title:'fixture-failure',reason:/end cleanly/,exit:'failed'},
  {title:'fixture-permission',reason:/end cleanly/},
  {stale:true,reason:/fresh shared artifacts/,exit:'exited'},
  {service:false,reason:/Configure the service checkout/,exit:'exited'},
  {existing:true,reason:/already been attempted/,exit:'exited'},
  {title:'fixture-target-running',existing:true,targetRunning:true,reason:/already been attempted/,exit:'exited'}
 ]){
  const url=await initiative(scenario);
  let target;
  if(scenario.existing){
   if(scenario.targetRunning)fs.unlinkSync(path.join(dir,'args.release'));
   target=(await launch(url,'planning')).id;
   if(!scenario.targetRunning)await ended(url,target,'exited');
  }
  if(scenario.stale)await artifact(url,'discovery');
  const {id}=await launch(url,'discovery',true);
  if(!scenario.stale)await artifact(url,'discovery');
  if(scenario.exit)await ended(url,id,scenario.exit);
  assert.match((await complete(url,'discovery',id)).autoAdvance.reason,scenario.reason);
  assert.equal((await plans(url)).length,scenario.existing?1:0);
  if(scenario.targetRunning){
   assert.equal((await plans(url))[0].status,'running');
   fs.writeFileSync(path.join(dir,'args.release'),'');
   await ended(url,target,'exited');
  }
  if(!scenario.exit){
   fs.writeFileSync(path.join(dir,'args.release'),'');
   await ended(url,id,'exited');
   await complete(url,'discovery',id);
   assert.deepEqual(await plans(url),[]);
  }
 }
});

test('approval gates hold with absent, stale, and current approval',async()=>{
 for(const approval of ['absent','stale','current']){
  const url=await initiative({workflow:['planning','implementation']});
  const {id}=await launch(url,'planning',true);
  await artifact(url,'plan');
  await artifact(url,'test-data');
  if(approval!=='absent')await request(url+'/approve','POST',{approver:'Fixture engineer'});
  if(approval==='stale')await artifact(url,'plan','Revised plan');
  await ended(url,id,'exited');
  assert.match((await complete(url,'planning',id)).autoAdvance.reason,
   approval==='current'?/approval-gated.*manually/:/approve the current/);
  assert.equal((await request(url)).sessions.length,1);
 }
});

test('server restart does not replay an unconsumed or spent opt-in',async()=>{
 const pending=await initiative(), spent=await initiative();
 const source=(await launch(pending,'discovery',true)).id;
 const finished=(await launch(spent,'discovery',true)).id;
 for(const [url,id] of [[pending,source],[spent,finished]]){
  await artifact(url,'discovery');
  await ended(url,id,'exited');
 }
 const {autoAdvance}=await complete(spent,'discovery',finished);
 await ended(spent,autoAdvance.id,'exited');
 await stopServer();
 await startServer();
 await complete(pending,'discovery',source);
 await complete(spent,'discovery',finished);
 assert.equal((await plans(pending)).length,0);
 assert.equal((await plans(spent)).length,1);
});
