'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);
async function gh(args) {
 try { const {stdout}=await exec('gh',args,{timeout:30000,maxBuffer:8*1024*1024}); return JSON.parse(stdout); }
 catch(e) { throw Error(`GitHub request failed: ${e.stderr?.trim() || e.message}`); }
}
function summarize(pr, reviews, login) {
 const mine=reviews.filter(r=>r.user?.login?.toLowerCase()===login.toLowerCase() && r.submitted_at && r.state!=='PENDING').sort((a,b)=>a.submitted_at.localeCompare(b.submitted_at));
 const last=mine.at(-1);
 return {number:pr.number,title:pr.title,url:pr.html_url,repository:pr.base.repo.full_name,author:pr.user.login,draft:pr.draft,headSha:pr.head.sha,updatedAt:pr.updated_at,review:last?{state:last.state,sha:last.commit_id,submittedAt:last.submitted_at}:null,newCommits:last?.commit_id ? last.commit_id!==pr.head.sha : null};
}
async function list() {
 const user=await gh(['api','user']);
 const queries=['assignee:@me','review-requested:@me','reviewed-by:@me'];
 const batches=await Promise.all(queries.map(q=>gh(['api','-X','GET','--paginate','--slurp','search/issues','-f',`q=org:bfi-finance is:pr is:open ${q}`,'-f','per_page=100'])));
 const items=new Map(); for(const pages of batches) for(const page of pages) {if(page.incomplete_results || page.total_count>1000) throw Error('GitHub search returned incomplete results. Narrow the search before relying on this list.'); for(const item of page.items) items.set(item.html_url,item);}
 const results=[]; const queue=[...items.values()].filter(x=>x.repository_url.split('/').at(-1)!=='bravo-mock-service');
 async function worker(){while(queue.length){const item=queue.shift(), match=new URL(item.html_url).pathname.match(/^\/bfi-finance\/([\w.-]+)\/pull\/(\d+)\/?$/i);if(!match)continue;const endpoint=`repos/bfi-finance/${match[1]}/pulls/${match[2]}`;const [pr,pages]=await Promise.all([gh(['api',endpoint]),gh(['api','--paginate','--slurp',`${endpoint}/reviews?per_page=100`])]);results.push(summarize(pr,pages.flat(),user.login));}}
 await Promise.all(Array.from({length:Math.min(queue.length,5)},worker));
 results.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));return {login:user.login,items:results};
}
module.exports={list,summarize};
