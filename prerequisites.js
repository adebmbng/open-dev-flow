'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const names=['bravo-gcloud-log-investigation','appointment-availability-diagnosis','atlassian-version-creation','auto-review-pr','claude-technical-note-writer','code-review','confluence-writer','graphify-layers','source-cited-investigation','technical-note-writer'];
const exists=p=>{try{return fs.statSync(p).isFile()}catch{return false}};
function cacheSkills(home,agent){const base=path.join(home,agent==='codex'?'.codex/plugins/cache':'.claude/plugins/cache','bfi-ai-agents','bfi-agent-skills');try{return fs.readdirSync(base).map(v=>path.join(base,v,'skills'))}catch{return []}}
async function check(agent){
 if(!['codex','claude','opencode'].includes(agent)) throw Error('Unknown agent');
 const home=os.homedir(); let cli=true;try{await run('which',[agent],{timeout:3000})}catch{cli=false}
 let mcp={status:'unknown',detail:cli?'Could not verify Atlassian MCP. Check the agent configuration and authentication.':'Install the agent CLI to check its MCP configuration.'};
 if(cli)try{
  const {stdout}=await run(agent,agent==='codex'?['mcp','list','--json']:['mcp','list'],{timeout:10000,maxBuffer:1024*1024});
  if(agent==='codex'){const servers=JSON.parse(stdout);const match=servers.find(s=>/atlassian/i.test(s.name));mcp=match?{status:match.enabled?'configured':'missing',detail:match.enabled?'Atlassian MCP is configured and enabled. Connection and authentication were not tested.':'Atlassian MCP is configured but disabled.'}:{status:'missing',detail:'No Atlassian MCP server was found in the agent configuration.'}}
  else {const line=stdout.split('\n').find(s=>/atlassian/i.test(s));mcp=line?{status:/connected/i.test(line)&&!/not connected|disconnected/i.test(line)?'connected':'configured',detail:/connected/i.test(line)&&!/not connected|disconnected/i.test(line)?'Atlassian MCP reports a connection.':'Atlassian MCP appears in the agent list; connection and authentication may need attention.'}:{status:'missing',detail:'No Atlassian MCP server was found in the agent list.'}}
 }catch{}
 let codacy={status:'missing',detail:'Install the Codacy Cloud CLI and make codacy available on PATH for the Codacy workflow.'};
 try{await run('which',['codacy'],{timeout:3000});codacy={status:'unknown',detail:'A codacy command was found, but the Codacy Cloud CLI could not be verified.'};try{const {stdout}=await run('codacy',['--help'],{timeout:5000,maxBuffer:1024*1024});if(/codacy-cloud-cli/i.test(stdout)&&/\bissues\b/.test(stdout)&&/\bfindings\b/.test(stdout))codacy={status:'found',detail:'Codacy Cloud CLI is available. Authentication, repository access and analysis data were not checked.'};}catch{}}catch{}
 const dirs=agent==='codex'?[path.join(home,'.codex/skills'),path.join(home,'.agents/skills'),...cacheSkills(home,agent)]:agent==='claude'?[path.join(home,'.claude/skills'),...cacheSkills(home,agent),...cacheSkills(home,'codex')]:[path.join(home,'.config/opencode/skills'),path.join(home,'.agents/skills'),path.join(home,'.claude/skills'),...cacheSkills(home,'codex')];
 const skills=names.map(name=>{const override=name==='auto-review-pr'?process.env.OPEN_DEV_FLOW_AUTO_REVIEW_SKILL:name==='code-review'?process.env.OPEN_DEV_FLOW_CODE_REVIEW_SKILL:null;return {name,found:override?exists(override):dirs.some(dir=>exists(path.join(dir,name,'SKILL.md')))};});
 let debugBible={status:'missing',detail:'Set up the shared debug bible checkout and global debugBible.path.'};
 try{const {stdout}=await run('git',['config','--global','--get','debugBible.path'],{timeout:3000});const checkout=stdout.trim();if(checkout){try{const result=await run('git',['-C',checkout,'rev-parse','--show-toplevel'],{timeout:3000});debugBible={status:'configured',detail:`Checkout configured at ${result.stdout.trim()}. Remote access, master branch and synchronization were not checked.`};}catch{debugBible={status:'missing',detail:'The configured debug bible path is not an accessible Git checkout.'};}}}catch{}
 let gcloud=false;try{await run('which',['gcloud'],{timeout:3000});gcloud=true}catch{}
 return {agent,cli,mcp,skills,codacy,gcloud,debugBible};
}
module.exports={check};
