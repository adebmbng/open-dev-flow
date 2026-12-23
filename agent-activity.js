'use strict';
const {SerializeAddon}=require('@xterm/addon-serialize');
const {Terminal}=require('@xterm/headless');

// Classify only recognizable controls in the visible terminal. Free-form output
// and unrecognized screens stay unknown; these states must never drive input.
function detectActivity(provider,screen,title=''){
 if(!['claude','codex','opencode'].includes(provider))return 'unknown';
 const lines=screen.split(/\r?\n/).filter(line=>line.trim()).slice(-14);
 const text=lines.join('\n').toLowerCase();
 const titleText=title.toLowerCase();
 const cancel=/esc(?:ape)? (?:to )?(?:cancel|dismiss)/.test(text);
 const choice=/enter (?:to )?(?:confirm|select|submit|allow)|\b(?:yes|no)\b|\b[1-9]\.\s/.test(text);
 const ask=/permission required|allow (?:this )?(?:command|tool|connection)\?|trust (?:this|the) (?:folder|directory)\?|do you want to (?:proceed|allow)/.test(text);
 if(provider==='codex'&&titleText.includes('action required'))return 'attention';
 if((ask&&choice)||(cancel&&choice&&/permission|allow|trust|proceed|confirm|select|submit/.test(text)))return 'attention';
 if(provider==='codex'&&/enter to submit (?:answer|all)|press enter to confirm or esc to cancel/.test(text))return 'attention';
 if(provider==='opencode'&&/permission required/.test(text))return 'attention';
 // Narrow (phone) terminals wrap this hint or cut it short: "esc to int…".
 if(/(?:esc|ctrl\+c)(?:\s+again)?\s+to\s+(?:interrupt|i[a-z]*…)/.test(text))return 'working';
 if(provider==='opencode'&&/\besc interrupt\b/.test(text))return 'working';
 // Claude animates its title while working, which survives any terminal width.
 if(provider==='claude'&&/^[◐◑◒◓]/.test(title))return 'working';
 if(provider==='codex'&&/(?:^|\s)[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏](?:\s|$)/.test(title))return 'working';
 if(cancel)return 'unknown';
 if(provider==='claude'&&lines.some(line=>/^\s*❯\s*$/.test(line))&&/shortcuts|shift\+tab|bypass permissions/.test(text))return 'ready';
 if(provider==='codex'&&lines.some(line=>/^\s*›\s*$/.test(line))&&/context left|shortcuts|working directory/.test(text))return 'ready';
 if(provider==='opencode'&&/ask anything/.test(text)&&(/tab|agents|model/.test(text)||lines.some(line=>/^\s*┃\s+Ask anything/.test(line))))return 'ready';
 return 'unknown';
}

function createActivityMonitor({provider,onState,scrollback=0,startupGrace=0,runDetector=detectActivity}){
 const terminal=new Terminal({cols:100,rows:30,scrollback,allowProposedApi:true});
 let state='unknown',timer=null,closed=false,title='',started=false,hinted=false;
 const readyAfter=Date.now()+startupGrace;
 const titleSubscription=terminal.onTitleChange(value=>{title=value;schedule()});
 function setState(next){if(next!==state){const previous=state;state=next;onState(next,previous)}}
 // Agents show suggestions and placeholders as dim text in an empty prompt. Drop
 // them so the prompt reads as empty; a typed draft is not dim and is kept.
 function lineText(line){
  const text=line?.translateToString(true)||'';
  if(!/^\s*[❯›]/.test(text))return text;
  let kept='';
  for(let x=0;x<line.length;x++){const cell=line.getCell(x);if(!cell.getWidth())continue;const chars=cell.getChars()||' ';if(cell.isDim()&&chars.trim())hinted=true;kept+=cell.isDim()?' ':chars}
  return kept.trimEnd();
 }
 function snapshot(){hinted=false;const b=terminal.buffer.active;return Array.from({length:terminal.rows},(_,i)=>lineText(b.getLine(b.viewportY+i))).join('\n');}
 function schedule(){if(!closed&&!timer)timer=setTimeout(sample,800)}
 function sample(){timer=null;if(closed)return;
  let next='unknown';
  try{next=runDetector(provider,snapshot(),title)}catch{}
  if(next==='working')started=true;
  // An agent launched with a prompt briefly shows a placeholder before starting it.
  if(next==='ready'&&hinted&&!started&&Date.now()<readyAfter){next='unknown';schedule()}
  setState(next);
 }
 return {
  write(data,parsed){if(!closed)terminal.write(data,()=>{schedule();parsed?.()})},
  // Queue the snapshot between parsed writes so live output starts at its boundary.
  restore(send){
   terminal.write('',()=>{
    if(closed)return;
    const addon=new SerializeAddon();
    terminal.loadAddon(addon);
    try{send({type:'output',cols:terminal.cols,rows:terminal.rows,data:addon.serialize()})}
    finally{addon.dispose()}
   });
  },
  input(data){if(!closed&&/[\r\n]/.test(data))setState('unknown')},
  resize(cols,rows){if(!closed){terminal.resize(cols,rows);schedule()}},
  close(){closed=true;if(timer)clearTimeout(timer);titleSubscription.dispose();terminal.dispose()}
 };
}
module.exports={createActivityMonitor,detectActivity};
