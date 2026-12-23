'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createActivityMonitor,detectActivity}=require('../agent-activity');
async function eventually(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('Timed out waiting for agent state')}

test('activity monitor uses the visible screen and reports only changes',async()=>{
 const states=[],screens=[];let result='working';
 const monitor=createActivityMonitor({provider:'claude',onState:(state,previous)=>states.push([state,previous]),runDetector:(provider,screen)=>{assert.equal(provider,'claude');screens.push(screen);return result}});
 try{
  monitor.write('working text');await eventually(()=>states.length===1);assert.deepEqual(states[0],['working','unknown']);
  result='attention';monitor.write('\x1b[2J\x1b[HApproval required');await eventually(()=>states.length===2);assert.deepEqual(states[1],['attention','working']);assert.match(screens[1],/Approval required/);assert.doesNotMatch(screens[1],/working text/);
  result='ready';monitor.write('\x1b[2J\x1b[HReady');await eventually(()=>states.length===3);assert.deepEqual(states[2],['ready','attention']);
  monitor.input('\r');assert.deepEqual(states[3],['unknown','ready']);
 }finally{monitor.close()}
});
test('provider-specific cues detect attention, work and ready without treating unknown output as done',()=>{
 assert.equal(detectActivity('claude','Do you want to proceed?\n  1. Yes\n  2. No\n'), 'attention');
 assert.equal(detectActivity('codex','Allow command?\nPress enter to confirm or esc to cancel'), 'attention');
 assert.equal(detectActivity('opencode','△ Permission required\nenter confirm'), 'attention');
 for(const provider of ['claude','codex','opencode'])assert.equal(detectActivity(provider,'Thinking... esc to interrupt'), 'working');
 assert.equal(detectActivity('claude','❯\nshift+tab to switch modes'), 'ready');
 assert.equal(detectActivity('codex','›\n75% context left'), 'ready');
 assert.equal(detectActivity('opencode','Ask anything\nTab agents'), 'ready');
 assert.equal(detectActivity('codex','A normal response that mentions permission.'), 'unknown');
 assert.equal(detectActivity('claude','❯\nesc to cancel'), 'unknown');
 assert.equal(detectActivity('unknown','❯\nshift+tab'), 'unknown');
});

test('review reconnect restores the current grid before subsequent live output',async()=>{
 const monitor=createActivityMonitor({provider:'claude',scrollback:1000,onState(){}});
 try{
  monitor.resize(112,32);
  monitor.write('old spinner\r\x1b[2Kcurrent spinner');
  const events=[];
  monitor.restore(screen=>events.push(screen));
  monitor.write(' next',()=>events.push('live'));
  await eventually(()=>events.length===2);
  const [screen,live]=events;
  assert.equal(screen.cols,112);
  assert.equal(screen.rows,32);
  assert.match(screen.data,/current spinner/);
  assert.doesNotMatch(screen.data,/old spinner|next/);
  assert.equal(live,'live');
 }finally{monitor.close()}
});

test('phone-width footers do not make a working agent look ready',()=>{
 const claude=footer=>`· Befuddling…\n──────\n❯ \n──────\n  ⏵⏵ bypass permissions on${footer}`;
 assert.equal(detectActivity('claude',claude(' · esc to int…'),''),'working');
 assert.equal(detectActivity('claude',claude(''),'◐ Claude Code'),'working');
 assert.equal(detectActivity('claude',claude(' · ← for agen…'),'✳ Claude Code'),'ready');
 assert.equal(detectActivity('codex','Working (0s • esc to\n  interrupt)'),'working');
 assert.equal(detectActivity('opencode',' ⬝⬝■■ esc interrupt'),'working');
 assert.equal(detectActivity('opencode',' ┃\n ┃ Ask anything… "Fix broken tests"\n ┃'),'ready');
 assert.equal(detectActivity('claude','Do you want to proceed?\n❯ 1. Yes\n  2. No\nesc to cancel','◐ Claude Code'),'attention');
});
test('dim suggestions leave the prompt ready but a typed draft does not',async()=>{
 for(const [provider,marker,footer] of [['claude','❯','⏵⏵ bypass permissions on'],['codex','›','? for shortcuts']]){
  const states=[];
  const monitor=createActivityMonitor({provider,onState:state=>states.push(state)});
  try{
   monitor.resize(42,16);
   monitor.write(`\x1b[2J\x1b[H${marker} \x1b[2mrun the tests\x1b[22m\r\n${footer}`);
   await eventually(()=>states.at(-1)==='ready');
   monitor.write(`\x1b[2J\x1b[H${marker} my draft\r\n${footer}`);
   await eventually(()=>states.at(-1)==='unknown');
  }finally{monitor.close()}
 }
});

test('a launch prompt holds back a placeholder prompt until work starts or the grace period ends',async()=>{
 const idle='\x1b[2J\x1b[H› \x1b[2mAsk Codex to do anything\x1b[22m\r\n? for shortcuts';
 for(const works of [true,false]){
  const states=[],began=Date.now();
  const monitor=createActivityMonitor({provider:'codex',startupGrace:works?60000:1500,onState:state=>states.push(state)});
  try{
   monitor.write(idle);
   if(works){
    await new Promise(r=>setTimeout(r,1000));assert.deepEqual(states,[]);
    monitor.write('\x1b[2J\x1b[HWorking (0s • esc to interrupt)');await eventually(()=>states.length===1);
    monitor.write(idle);
   }
   await eventually(()=>states.at(-1)==='ready');
   assert.deepEqual(states,works?['working','ready']:['ready']);
   if(!works)assert.ok(Date.now()-began>=1500);
  }finally{monitor.close()}
 }
});
