'use strict';
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');

const root = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'flow-auto-test-'));
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
for (const provider of ['codex', 'claude', 'opencode']) {
 fs.writeFileSync(path.join(bin, provider), `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const provider = ${JSON.stringify(provider)};
const args = process.argv.slice(2);
const base = ${JSON.stringify(dir)};
const marker = name => path.join(base, name);
process.on('uncaughtException', error => {
 fs.appendFileSync(marker('fixture-errors'), String(error.stack));
 process.exit(1);
});
const flag = name => args[args.indexOf(name) + 1];
const json = value => console.log(JSON.stringify(value));
if (args.includes('--help')) {
 const missing = fs.existsSync(marker('missing-claude-flag')) ? fs.readFileSync(marker('missing-claude-flag'), 'utf8') : '';
 if (provider === 'claude') {
  assert.equal(fs.realpathSync(process.env.HOME), process.cwd());
  for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.equal(process.env[key], undefined);
 }
 console.log(fs.existsSync(marker('incompatible-' + provider)) ? 'unsupported' : {
  codex: '--ask-for-approval --ignore-user-config --ignore-rules --ephemeral --output-schema --output-last-message --sandbox --json --disable',
  claude: '--bare --safe-mode --print --tools --disallowedTools --strict-mcp-config --mcp-config --permission-mode --json-schema --output-format --no-session-persistence --settings --permission-prompts',
  opencode: '--format --model --agent'
 }[provider].split(' ').filter(option => provider !== 'claude' || option !== missing).join(' '));
 process.exit();
}
if (args[0] === 'features') {
 for (const name of ['shell_tool','unified_exec','plugins','hooks']) console.log(name + ' stable true');
 process.exit();
}
if (args[0] === '--version') { console.log('1.3.10'); process.exit(); }
if (args[0] === 'debug') {
 assert.equal(fs.statSync(path.join(process.env.XDG_CONFIG_HOME,'opencode')).mode & 0o777, 0o500);
 assert.equal(new Set(['XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME'].map(k=>process.env[k])).size,4);
 const config = JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG));
 if (fs.existsSync(marker('unsafe-policy'))) config.permission.bash = 'allow';
 json(config);
 process.exit();
}
if (provider === 'codex' && !args.includes('exec')) {
 const ready=()=>process.stdout.write('\\x1b[2J\\x1b[HFixture work ready\\n›\\nshortcuts\\n');
 const rl=require('node:readline').createInterface({input:process.stdin});
 rl.on('line',line=>{
  const engineer=line.match(/^Read (".*?") and atomically write the decision JSON to (".*?")\\./);
  if(engineer){
   const context=JSON.parse(fs.readFileSync(JSON.parse(engineer[1]),'utf8'));
   const decision=context.stage==='planning' && !context.artifacts && !context.terminal.includes('Confirmed choice A and test B')
    ? {action:'message',message:'Confirmed choice A\\nand test B'}
    : {action:context.artifacts?'complete':'capture',message:''};
   fs.writeFileSync(JSON.parse(engineer[2]),JSON.stringify(decision));
   ready();
   return;
  }
  const match=line.match(/Write a UTF-8 JSON object to (.+?), using exactly these keys: (.+?)\\./);
  if(match){
   const result=Object.fromEntries(match[2].split(', ').map(k=>[k,k==='test-data'?'| Case | Expected |\\n| --- | --- |\\n| A | B |':'# Fixture '+k+'\\nVerified work']));
   fs.writeFileSync(match[1]+'.tmp',JSON.stringify(result));
   fs.renameSync(match[1]+'.tmp',match[1]);
   ready();
  } else if(line==='Confirmed choice A and test B'){
   process.stdout.write('Confirmed choice A and test B\\n');
  } else ready();
 });
 ready();
 return;
}
process.exit(1);
`, {mode:0o755});
}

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
async function startServer(overrides={}){
 child=spawn(process.execPath,['-e',childScript],{cwd:root,env:{
  PATH:bin + ":/usr/bin:/bin", HOST:'127.0.0.1', HOME:path.join(dir,'account-home'),
  WORKFLOW_DATA_DIR:dir, TMPDIR:dir, OPEN_DEV_FLOW_OPENCODE_MODEL:'openai/fixture-model',
  SYNTHETIC_UNRELATED_SECRET:'synthetic-subprocess-isolation-marker',
  OPENAI_API_KEY:'synthetic-openai-key', ANTHROPIC_API_KEY:'synthetic-anthropic-key',
  CLAUDE_CODE_OAUTH_TOKEN:'synthetic-oauth-token', ...overrides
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
 if(workflow.includes('discovery'))await request(url+'/repos/discovery','PUT',{path:dir});
 if(service&&workflow.includes('planning'))await request(url+'/repos/service','PUT',{path:dir});
 return url;
}
const control=(url,action,provider)=>request(url+'/automation','POST',{action,provider});
const state=url=>request(url+'/automation');
async function waitFor(url,status){
 for(let i=0;i<750;i++){
  const value=await state(url);
  if(value.status===status)return value;
  if(value.status==='paused')assert.fail(value.reason);
  await delay(20);
 }
 const errors=path.join(dir,'fixture-errors');
 assert.fail('Expected '+status+', got '+JSON.stringify(await state(url))+(fs.existsSync(errors)?'\n'+fs.readFileSync(errors,'utf8'):''));
}

before(()=>startServer());
after(async()=>{await stopServer();fs.rmSync(dir,{recursive:true,force:true});});

test('opens ordinary sessions, captures artifacts, and approves before implementation',async()=>{
 const url=await initiative({workflow:['discovery','planning','implementation']});
 assert.equal((await state(url)).status,'off');
 await control(url,'start','codex');
 await waitFor(url,'completed');
 const record=await request(url);
 const steps=record.sessions.filter(s=>s.stage!=='initiative-engineer');
 assert.deepEqual(steps.map(s=>s.stage).reverse(),['discovery','planning','implementation']);
 assert.equal(record.sessions.length,4);
 assert.ok(record.automation.engineerSessionId);
 assert.ok(steps.every(s=>s.cwd===dir || s.cwd===fs.realpathSync(dir)));
 assert.deepEqual(record.artifacts.map(a=>a.kind),['discovery','plan','test-data','implementation']);
 assert.equal(record.approval.approver,'Engineer agent');
 assert.equal(record.approval.valid,true);
 assert.equal(JSON.parse(steps[0].manifest).approval.digest,record.approval.digest);
});

test('missing checkout pauses without generating artifacts',async()=>{
 const url=await initiative({workflow:['planning'],service:false});
 await control(url,'start','codex');
 assert.match((await waitFor(url,'paused')).reason,/checkout/);
 assert.deepEqual((await request(url)).artifacts,[]);
});

test('pause preserves the visible session and resume reuses it',async()=>{
 const url=await initiative({workflow:['discovery']});
 const started=await control(url,'start','codex');
 assert.ok(started.sessionId);
 assert.ok(started.engineerSessionId);
 assert.equal(started.engineerActivity,'Waiting for the coding agent');
 await control(url,'pause');
 const paused=await waitFor(url,'paused');
 assert.equal(paused.sessionId,started.sessionId);
 assert.equal(paused.engineerSessionId,started.engineerSessionId);
 assert.equal((await request(url)).sessions[0].status,'running');
 await control(url,'resume');
 await waitFor(url,'completed');
 assert.equal((await request(url)).sessions.length,2);
});

test('per-step controls validate, pause for manual work and never approve a review step',async()=>{
 const url=await initiative({workflow:['planning']});
 const start=modes=>({action:'start',provider:'codex',modes});
 await request(url+'/automation','POST',start({discovery:'automatic'}),400);
 await request(url+'/automation','POST',start({planning:'manual'}));
 assert.match((await waitFor(url,'paused')).reason,/manually/);
 assert.equal((await request(url)).sessions.length,0);
 await request(url+'/automation','POST',{action:'resume',modes:{planning:'review'}});
 const paused=await waitFor(url,'paused');
 assert.equal(paused.modes.planning,'review');
 assert.match(paused.reason,/Review and approve/);
 const record=await request(url);
 assert.equal(record.artifacts.length,2);
 assert.ok(!record.approval?.valid);
 await control(url,'resume');
 assert.equal((await waitFor(url,'paused')).reviewStep,'planning');
 assert.equal((await request(url)).sessions.length,record.sessions.length);
 await request(url+'/stages/planning','PUT',{status:'completed'});
 await control(url,'resume');
 assert.match((await waitFor(url,'paused')).reason,/Approve the saved plan/);
 await request(url+'/approve','POST',{approver:'Human'});
 await control(url,'resume');
 await waitFor(url,'completed');
 assert.equal((await request(url)).approval.approver,'Human');
});

test('archive is reversible and preserves dashboard progress',async()=>{
 const url=await initiative({workflow:['discovery']});
 await request(url+'/stages/discovery','PUT',{status:'blocked'});
 const summary=async()=> (await request('/api/changes')).find(c=>url.endsWith(c.id));
 assert.equal((await summary()).blocked,1);
 await request(url+'/archive','PUT',{archived:true});
 assert.equal((await summary()).archived,1);
 await request(url+'/automation','POST',{action:'start',provider:'codex'},400);
 await request(url+'/sessions','POST',{stage:'discovery',provider:'codex'},400);
 await request(url+'/archive','PUT',{archived:false});
 assert.equal((await summary()).archived,0);
 await request(url+'/stages/discovery','PUT',{status:'completed'});
 assert.equal((await summary()).done,1);
});
