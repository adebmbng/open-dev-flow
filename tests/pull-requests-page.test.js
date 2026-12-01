'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

test('review exit refreshes GitHub status even when a refresh is already in flight', async () => {
 const root = path.join(__dirname, '..');
 const dom = new JSDOM(fs.readFileSync(path.join(root, 'public/pull-requests.html'), 'utf8'), { url:'http://localhost/pull-requests.html', runScripts:'outside-only' });
 const w = dom.window, url = 'https://github.com/bfi-finance/repo/pull/1', sockets = [];
 const pr = {url,title:'Example',repository:'bfi-finance/repo',number:1,author:'author',draft:false,review:null};
 let requests = 0, release, selectedProvider;
 const response = data => ({ok:true,json:async()=>data});
 w.fetch = async (endpoint, options) => {
  if(endpoint==='/api/bootstrap')return response({token:'token',providers:{claude:true,codex:true,opencode:true}});
  if(endpoint==='/api/pull-requests/session'){if(options.method==='POST'){selectedProvider=JSON.parse(options.body).provider;return response({id:'session',provider:selectedProvider});}return response([]);}
  if(endpoint==='/api/pull-requests'){
   requests++;
   if(requests===2)await new Promise(resolve=>{release=resolve;});
   return response({login:'me',items:[{...pr,review:requests>=3?{state:'APPROVED'}:null}]});
  }
  throw Error(`Unexpected request ${endpoint}`);
 };
 w.WebSocket = class { static OPEN=1; constructor(){this.readyState=1;sockets.push(this);} send(){} };
 w.Terminal = class {loadAddon(){} open(){} onData(){} write(){}};
 w.FitAddon = {FitAddon:class {fit(){}}};
 w.eval(fs.readFileSync(path.join(root,'public/pull-requests.js'),'utf8'));
 const wait = async predicate => {for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 try {
  await wait(()=>w.document.querySelector('.review-button'));
  w.document.querySelector('#review-agent').value='codex';
  w.document.querySelector('.review-button').click();
  await wait(()=>sockets.length===1);
  assert.equal(selectedProvider,'codex');
  assert.match(w.document.querySelector('.review-panel h3').textContent,/Codex/);
  sockets[0].onmessage({data:JSON.stringify({type:'activity',state:'ready'})});
  assert.match(w.document.querySelector('.review-panel').textContent,/The agent is ready for input/);
  assert.equal(w.document.querySelector('.review-panel button').textContent,'Close session');
  await wait(()=>requests===2);
  await wait(()=>release);
  sockets[0].onmessage({data:JSON.stringify({type:'exit',code:0})});
  release();
  await wait(()=>w.document.querySelector('.pr-flags').textContent.includes('Approved'));
  assert.equal(requests,3);
  assert.match(w.document.querySelector('.review-panel').textContent,/Review ended \(exit code 0\)/);
 } finally {dom.window.close();}
});

test('disables review for changes requested, commented, and approved statuses', async () => {
 const root=path.join(__dirname,'..');
 const dom=new JSDOM(fs.readFileSync(path.join(root,'public/pull-requests.html'),'utf8'),{url:'http://localhost/pull-requests.html',runScripts:'outside-only'});
 const w=dom.window;
 const items=['CHANGES_REQUESTED','COMMENTED','APPROVED',null].map((state,i)=>({url:`https://github.com/bfi-finance/repo/pull/${i+1}`,title:`PR ${i+1}`,repository:'bfi-finance/repo',number:i+1,author:'author',draft:false,review:state?{state}:null}));
 w.fetch=async url=>({ok:true,json:async()=>url==='/api/bootstrap'?{token:'token',providers:{claude:true,codex:true,opencode:true}}:url==='/api/pull-requests/session'?[]:{login:'me',items}});
 w.eval(fs.readFileSync(path.join(root,'public/pull-requests.js'),'utf8'));
 try {
  for(let i=0;i<100&&w.document.querySelectorAll('.review-button').length<4;i++)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual([...w.document.querySelectorAll('.review-button')].map(button=>button.disabled),[true,true,true,false]);
 } finally {dom.window.close();}
});

test('enables another review after new commits arrive, unless the PR is a draft', async () => {
 const root=path.join(__dirname,'..');
 const dom=new JSDOM(fs.readFileSync(path.join(root,'public/pull-requests.html'),'utf8'),{url:'http://localhost/pull-requests.html',runScripts:'outside-only'});
 const w=dom.window;
 let newCommits=false;
 const items=()=>['CHANGES_REQUESTED','COMMENTED','APPROVED','APPROVED'].map((state,i)=>({url:`https://github.com/bfi-finance/repo/pull/${i+1}`,title:`PR ${i+1}`,repository:'bfi-finance/repo',number:i+1,author:'author',draft:i===3,review:{state},newCommits}));
 w.fetch=async url=>({ok:true,json:async()=>url==='/api/bootstrap'?{token:'token',providers:{claude:true}}:url==='/api/pull-requests/session'?[]:{login:'me',items:items()}});
 w.eval(fs.readFileSync(path.join(root,'public/pull-requests.js'),'utf8'));
 const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 try {
  await wait(()=>w.document.querySelectorAll('.review-button').length===4);
  assert.deepEqual([...w.document.querySelectorAll('.review-button')].map(button=>button.disabled),[true,true,true,true]);
  newCommits=true;
  w.document.querySelector('#refresh').click();
  await wait(()=>w.document.querySelector('.pr-flags').textContent.includes('New commits'));
  assert.deepEqual([...w.document.querySelectorAll('.review-button')].map(button=>button.disabled),[false,false,false,true]);
 } finally {dom.window.close();}
});
