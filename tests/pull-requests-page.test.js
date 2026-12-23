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
 w.Terminal = class {loadAddon(){} open(){} onData(){} attachCustomKeyEventHandler(){} write(){}};
 w.FitAddon = {FitAddon:class {fit(){}}};
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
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
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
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
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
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

test('filters review queues, search, and live session changes', async () => {
 const root=path.join(__dirname,'..');
 const dom=new JSDOM(fs.readFileSync(path.join(root,'public/pull-requests.html'),'utf8'),{url:'http://localhost/pull-requests.html',runScripts:'outside-only'});
 const w=dom.window, sockets=[];
 w.scrollTo=()=>{};
 const items=[
  {title:'First change',review:null,newCommits:null},
  {title:'Updated change',review:{state:'APPROVED'},newCommits:true},
  {title:'Already reviewed',review:{state:'APPROVED'},newCommits:false},
  {title:'Draft change',review:null,draft:true}
 ].map((pr,i)=>({url:`https://github.com/bfi-finance/repo/pull/${i+1}`,repository:'bfi-finance/repo',number:i+1,author:'alice',draft:false,...pr}));
 const response=data=>({ok:true,json:async()=>data});
 w.fetch=async (url,options)=>url==='/api/bootstrap'?response({token:'token',providers:{claude:true}}):url==='/api/pull-requests/session'?response(options.method==='POST'?{id:'session',provider:'claude'}:[]):response({login:'me',items});
 w.WebSocket=class {static OPEN=1;constructor(){this.readyState=1;sockets.push(this);}send(){}};
 w.Terminal=class {loadAddon(){} open(){} onData(){} attachCustomKeyEventHandler(){} write(){}};
 w.FitAddon={FitAddon:class {fit(){}}};
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root,'public/pull-requests.js'),'utf8'));
 const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 const visible=()=>[...w.document.querySelectorAll('.pr-card')].filter(card=>!card.hidden).map(card=>card.querySelector('h2').textContent);
 const select=filter=>w.document.querySelector(`[data-filter="${filter}"]`).click();
 try {
  await wait(()=>w.document.querySelectorAll('.pr-card').length===4);
  assert.deepEqual(visible(),['First change','Updated change']);
  select('reviewed');assert.deepEqual(visible(),['Already reviewed']);
  select('draft');assert.deepEqual(visible(),['Draft change']);
  select('all');const search=w.document.querySelector('#pr-search');search.value='#2';search.dispatchEvent(new w.Event('input'));assert.deepEqual(visible(),['Updated change']);
  search.value='missing';search.dispatchEvent(new w.Event('input'));assert.match(w.document.querySelector('#filter-status').textContent,/No pull requests/);
  search.value='';search.dispatchEvent(new w.Event('input'));select('needs-review');
  w.document.querySelector('.review-button').click();await wait(()=>sockets.length===1);
  assert.deepEqual(visible(),['Updated change']);
  assert.equal(w.document.querySelector('.review-panel').closest('.pr-detail').className,'pr-detail');
  w.document.querySelector('#back-to-queue').click();
  assert.equal(w.document.querySelector('.review-panel').hidden,true);
  assert.equal(w.document.querySelector('[data-filter="needs-review"]').getAttribute('aria-pressed'),'true');
  select('in-progress');assert.deepEqual(visible(),['First change']);
  w.document.querySelector('.pr-card:not([hidden]) .review-button').click();
  assert.equal(w.document.querySelector('.review-panel').hidden,false);
  assert.equal(sockets.length,1);
  sockets[0].onmessage({data:JSON.stringify({type:'exit',code:0})});assert.deepEqual(visible(),[]);
  await wait(()=>!w.document.querySelector('#refresh').disabled);
 } finally {dom.window.close();}
});

test('notifies once when a PR becomes ready and marks it in the list', async () => {
 const root=path.join(__dirname,'..');
 const dom=new JSDOM(fs.readFileSync(path.join(root,'public/pull-requests.html'),'utf8'),{url:'http://localhost/pull-requests.html',runScripts:'outside-only'});
 const w=dom.window, notifications=[];
 let draft=true, requests=0;
 const pr=()=>({url:'https://github.com/bfi-finance/repo/pull/7',title:'New work',repository:'bfi-finance/repo',number:7,author:'alice',draft,review:null});
 w.Notification=class {static permission='default';static async requestPermission(){this.permission='granted';return 'granted';}constructor(title,options){notifications.push({title,...options});}close(){}};
 w.fetch=async url=>({ok:true,json:async()=>{if(url==='/api/bootstrap')return {token:'token',providers:{claude:true}};if(url==='/api/pull-requests/session')return [];requests++;return {login:'me',items:[pr()]};}});
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-clipboard.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-search.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root, 'public/terminal-keys.js'), 'utf8'));
 w.eval(fs.readFileSync(path.join(root,'public/pull-requests.js'),'utf8'));
 const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 try {
  await wait(()=>requests===1&&!w.document.querySelector('#refresh').disabled);
  assert.equal(notifications.length,0);assert.equal(w.document.querySelector('.ready-for-review'),null);
  w.document.querySelector('#notification-toggle').click();await wait(()=>w.Notification.permission==='granted');
  draft=false;w.document.querySelector('#refresh').click();await wait(()=>requests===2&&!w.document.querySelector('#refresh').disabled);
  assert.equal(notifications.length,1);assert.match(notifications[0].body,/repo #7: New work/);assert.equal(w.document.querySelector('.ready-for-review').textContent,'Ready to review');
  w.document.querySelector('#refresh').click();await wait(()=>requests===3&&!w.document.querySelector('#refresh').disabled);assert.equal(notifications.length,1);
 } finally {dom.window.close();}
});
