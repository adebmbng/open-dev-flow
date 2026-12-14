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
