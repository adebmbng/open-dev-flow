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
 if(/(?:esc|ctrl\+c)(?: again)? to interrupt/.test(text))return 'working';
 if(provider==='codex'&&/(?:^|\s)[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏](?:\s|$)/.test(title))return 'working';
 if(cancel)return 'unknown';
 if(provider==='claude'&&lines.some(line=>/^\s*❯\s*$/.test(line))&&/shortcuts|shift\+tab|bypass permissions/.test(text))return 'ready';
 if(provider==='codex'&&lines.some(line=>/^\s*›\s*$/.test(line))&&/context left|shortcuts|working directory/.test(text))return 'ready';
 if(provider==='opencode'&&/ask anything/.test(text)&&/tab|agents|model/.test(text))return 'ready';
 return 'unknown';
}

function createActivityMonitor({provider,onState,scrollback=0,runDetector=detectActivity}){
 const terminal=new Terminal({cols:100,rows:30,scrollback,allowProposedApi:true});
 let state='unknown',timer=null,closed=false,title='';
 const titleSubscription=terminal.onTitleChange(value=>{title=value;schedule()});
 function setState(next){if(next!==state){const previous=state;state=next;onState(next,previous)}}
 function snapshot(){const b=terminal.buffer.active;return Array.from({length:terminal.rows},(_,i)=>b.getLine(b.viewportY+i)?.translateToString(true)||'').join('\n');}
 function schedule(){if(!closed&&!timer)timer=setTimeout(sample,800)}
 function sample(){timer=null;if(closed)return;try{setState(runDetector(provider,snapshot(),title))}catch{setState('unknown')}}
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
