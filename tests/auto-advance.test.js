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
 console.log(fs.existsSync(marker('incompatible-' + provider)) ? 'unsupported' : {
  codex: '--ask-for-approval --ignore-user-config --ignore-rules --ephemeral --output-schema --output-last-message --sandbox --json --disable',
  claude: '--bare --tools --disallowedTools --strict-mcp-config --mcp-config --permission-mode --json-schema --output-format --no-session-persistence',
  opencode: '--format --model --agent'
 }[provider]);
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
assert(!args.some(arg => /dangerously|bypassPermissions|approve-for-me|full-access/.test(arg)));
assert.equal(fs.realpathSync(process.env.HOME), process.cwd());
assert.equal(process.env.SYNTHETIC_UNRELATED_SECRET, undefined);
assert.equal(process.env.OPENAI_API_KEY, provider === 'claude' ? undefined : 'synthetic-openai-key');
assert.equal(process.env.ANTHROPIC_API_KEY, provider === 'claude' ? 'synthetic-anthropic-key' : undefined);
const prompt = fs.readFileSync(0, 'utf8');
const context = JSON.parse(prompt.split('\\n').at(-1));
assert.equal(context.checkout, undefined);
fs.appendFileSync(marker('launches'), JSON.stringify({provider, stage: context.stage, title: context.title}) + '\\n');
if (context.title === 'fixture-failed') process.exit(1);
const kinds = context.stage === 'planning' ? ['plan','test-data'] : ['discovery'];
const artifacts = Object.fromEntries(kinds.map(kind => [kind, kind === 'test-data'
 ? '| Scenario | Result |\\n| --- | --- |\\n| Synthetic input | Expected output |'
 : '# Synthetic ' + kind + '\\nFixture evidence for a fictional initiative.']));
if (context.title === 'fixture-invalid') artifacts[kinds[0]] = '   ';
if (context.title === 'fixture-wrong-kind') artifacts.extra = 'wrong';
const result = { status:'completed', reason:'', artifacts };
if (context.title === 'fixture-blocked') {
 result.status = 'blocked';
 result.reason = 'Supply the missing synthetic requirements.';
}
if (context.stage === 'planning' && context.title === 'fixture-invalid-table') artifacts['test-data'] = 'Not a table';
function finish() {
 if (provider === 'codex') {
  assert.equal(flag('--sandbox'), 'read-only');
  assert.equal(flag('--ask-for-approval'), 'never');
  assert(args.includes('--ignore-user-config') && args.includes('--ephemeral'));
  for (const feature of ['shell_tool','unified_exec','plugins','hooks']) assert(args.includes(feature));
  assert.deepEqual(JSON.parse(fs.readFileSync(flag('--output-schema'))).properties.artifacts.required, kinds);
  if (context.title !== 'fixture-missing') fs.writeFileSync(flag('--output-last-message'), JSON.stringify(result));
  json({type:context.title === 'fixture-no-completion' ? 'turn.started' : 'turn.completed'});
 } else if (provider === 'claude') {
  assert.equal(flag('--permission-mode'), 'dontAsk');
  assert.equal(flag('--tools'), '');
  assert.equal(flag('--disallowedTools'), '*');
  assert(args.includes('--bare') && args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'));
  assert.deepEqual(JSON.parse(fs.readFileSync(flag('--mcp-config'))), {mcpServers:{}});
  json({type:'result', subtype:'success', is_error:false, structured_output:result});
 } else {
  assert.equal(process.env.OPENCODE_PURE, 'true');
  assert.equal(flag('--agent'), 'artifact-drafter');
  assert.equal(flag('--format'), 'json');
  json({type:'step_start'});
  json({type:'text',part:{text:JSON.stringify(result)}});
  json({type:'step_finish',part:{reason:'stop'}});
 }
}
if (context.title === 'fixture-hold' && !fs.existsSync(marker('release'))) {
 const hold = setInterval(() => { if (fs.existsSync(marker('release'))) { clearInterval(hold); finish(); } }, 20);
 setTimeout(() => process.exit(1), 5000).unref();
} else finish();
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
async function startServer(){
 child=spawn(process.execPath,['-e',childScript],{cwd:root,env:{
  PATH:bin+path.delimiter+process.env.PATH, HOST:'127.0.0.1',
  WORKFLOW_DATA_DIR:dir, TMPDIR:dir, OPEN_DEV_FLOW_OPENCODE_MODEL:'openai/fixture-model',
  SYNTHETIC_UNRELATED_SECRET:'synthetic-subprocess-isolation-marker',
  OPENAI_API_KEY:'synthetic-openai-key', ANTHROPIC_API_KEY:'synthetic-anthropic-key'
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
const artifact=(url,kind,content='Engineer reviewed synthetic evidence')=>request(url+'/artifacts/'+kind,'PUT',{content});
const control=(url,action,provider,status)=>request(url+'/automation','POST',{action,provider},status);
const state=url=>request(url+'/automation');
const complete=(url,stage,status)=>request(url+'/stages/'+stage,'PUT',{status:'completed'},status);
const approve=url=>request(url+'/approve','POST',{approver:'Fixture engineer'});
const launches=()=>fs.existsSync(path.join(dir,'launches'))
 ? fs.readFileSync(path.join(dir,'launches'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
 : [];
async function waitFor(url,status){
 for(let i=0;i<150;i++){
  const value=await state(url);
  if(value.status===status)return value;
  await delay(20);
 }
 const errors=path.join(dir,'fixture-errors');
 assert.fail('Expected '+status+', got '+JSON.stringify(await state(url))+(fs.existsSync(errors)?'\n'+fs.readFileSync(errors,'utf8'):''));
}

before(startServer);
after(async()=>{await stopServer();fs.rmSync(dir,{recursive:true,force:true});});

test('default off, provider must be explicit, and manual completion does not launch the queue',async()=>{
 const html=await request('/');
 assert.match(html,/id="initiative-automation"/);
 for(const provider of ['codex','claude','opencode']) assert.match(html,new RegExp('value="'+provider+'"'));
 const url=await initiative();
 assert.equal((await state(url)).status,'off');
 await control(url,'start',undefined,400);
 await artifact(url,'discovery');
 await complete(url,'discovery');
 assert.equal((await state(url)).status,'off');
 assert.deepEqual(launches(),[]);
});

for(const provider of ['codex','claude','opencode']){
 test(provider+' traverses the initiative and persists one version of each artifact',async()=>{
  const title='fixture-'+provider;
  const url=await initiative({title}), isolated=await initiative();
  await control(url,'start',provider);
  await control(url,'start',provider);
  await waitFor(url,'completed');
  await complete(url,'discovery');
  await control(url,'resume');
  const record=await request(url);
  assert.equal(record.automation.provider,provider);
  assert.equal(record.automation.stage,null);
  assert.deepEqual(record.stages.map(s=>s.status),['completed','completed']);
  assert.deepEqual(record.artifacts.map(a=>[a.kind,a.version]),[['discovery',1],['plan',1],['test-data',1]]);
  assert.deepEqual(launches().filter(a=>a.title===title).map(a=>[a.provider,a.stage]),[[provider,'discovery'],[provider,'planning']]);
  assert.equal((await state(isolated)).status,'off');
  assert.deepEqual((await request(isolated)).artifacts,[]);
 });
}

test('human approval wakes the queue, then unsupported work requires manual completion',async()=>{
 const url=await initiative({workflow:['planning','implementation','discovery']});
 await artifact(url,'plan');
 await artifact(url,'test-data');
 await complete(url,'planning');
 await approve(url);
 await artifact(url,'plan','Revised synthetic plan');
 await control(url,'start','codex');
 assert.match((await waitFor(url,'approval')).reason,/stale/i);
 await complete(url,'implementation',400);
 await approve(url);
 assert.match((await state(url)).reason,/implementation manually/);
 assert.equal((await state(url)).stage,'implementation');
 await control(url,'resume');
 assert.equal((await state(url)).stage,'implementation');
 await artifact(url,'implementation');
 await complete(url,'implementation');
 await control(url,'resume');
 await waitFor(url,'completed');
});

test('invalid, missing, unsuccessful and failed results pause without saving or advancing',async()=>{
 for(const [name,reason] of Object.entries({
  invalid:/content/, 'wrong-kind':/unexpected/, missing:/result file/,
  'no-completion':/successful turn/, failed:/generation failed/, blocked:/missing synthetic requirements/
 })){
  const url=await initiative({title:'fixture-'+name});
  await control(url,'start','codex');
  assert.match((await waitFor(url,'paused')).reason,reason);
  const result=await request(url);
  assert.deepEqual(result.artifacts,[]);
  assert.deepEqual(result.stages,[]);
  assert.equal(result.automation.stage,'discovery');
 }
});

test('an invalid planning table saves neither planning artifact and leaves approval locked',async()=>{
 const url=await initiative({title:'fixture-invalid-table',workflow:['discovery','planning','implementation']});
 await control(url,'start','codex');
 const paused=await waitFor(url,'paused');
 assert.equal(paused.stage,'planning');
 assert.match(paused.reason,/invalid or empty/);
 const record=await request(url);
 assert.deepEqual(record.artifacts.map(a=>a.kind),['discovery']);
 assert.equal(record.approval,null);
 await request(url+'/approve','POST',{approver:'Fixture engineer'},400);
});

test('automatic planning waits for explicit approval before the first gated step',async()=>{
 const url=await initiative({workflow:['planning','implementation']});
 await control(url,'start','claude');
 const waiting=await waitFor(url,'approval');
 assert.equal(waiting.stage,'implementation');
 const record=await request(url);
 assert.deepEqual(record.artifacts.map(a=>a.kind),['plan','test-data']);
 assert.equal(record.approval,null);
 assert.equal((await approve(url)).valid,true);
 assert.match((await state(url)).reason,/implementation manually/);
});

test('incompatible CLI flags and unsafe effective permissions fail closed',async()=>{
 for(const [marker,provider,reason] of [
  ['incompatible-claude','claude',/safe automatic mode/],
  ['unsafe-policy','opencode',/effective configuration/]
 ]){
  fs.writeFileSync(path.join(dir,marker),'');
  const title='fixture-'+marker,url=await initiative({title});
  await control(url,'start',provider);
  assert.match((await waitFor(url,'paused')).reason,reason);
  assert(!launches().some(a=>a.title===title));
  fs.unlinkSync(path.join(dir,marker));
 }
});

test('missing checkout and existing artifacts pause without overwriting an engineer version',async()=>{
 const url=await initiative({service:false});
 await control(url,'start','codex');
 assert.match((await waitFor(url,'paused')).reason,/service checkout/);
 assert.equal((await state(url)).stage,'planning');
 await artifact(url,'plan');
 await request(url+'/repos/service','PUT',{path:dir});
 await control(url,'resume');
 assert.match((await state(url)).reason,/already has saved artifacts/);
 assert.deepEqual((await request(url)).artifacts.map(a=>[a.kind,a.version]),[['discovery',1],['plan',1]]);
});

test('pause cancels without storing output; restart retains the cursor and requires explicit resume',async()=>{
 const url=await initiative({title:'fixture-hold'});
 await control(url,'start','codex');
 await control(url,'pause');
 await waitFor(url,'paused');
 assert.deepEqual((await request(url)).artifacts,[]);
 await control(url,'resume');
 assert.equal((await state(url)).status,'running');
 for(let i=0;i<100&&!launches().some(a=>a.title==='fixture-hold');i++)await delay(20);
 assert(launches().some(a=>a.title==='fixture-hold'));
 await stopServer();
 await startServer();
 assert.match((await state(url)).reason,/interrupted/i);
 assert.deepEqual((await request(url)).artifacts,[]);
 fs.writeFileSync(path.join(dir,'release'),'');
 for(let i=0;i<150;i++){
  try { await control(url,'resume'); break; }
  catch (error) {
   assert.match(error.message,/previous agent is still stopping/);
   await delay(20);
  }
 }
 await waitFor(url,'completed');
 assert(!fs.readdirSync(dir).some(name=>name.startsWith('open-dev-flow-auto-')));
 await stopServer();
 await startServer();
 assert.equal((await state(url)).status,'completed');
 assert.deepEqual((await request(url)).artifacts.map(a=>a.version),[1,1,1]);
});
