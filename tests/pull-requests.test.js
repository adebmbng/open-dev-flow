'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {summarize}=require('../pull-requests');
const pr={number:42,title:'Change',html_url:'https://github.com/bfi-finance/service/pull/42',base:{repo:{full_name:'bfi-finance/service'}},user:{login:'author'},draft:false,head:{sha:'new'},updated_at:'2026-01-02'};
test('uses the latest submitted review by the signed-in user and compares its commit',()=>{const reviews=[{user:{login:'ME'},state:'APPROVED',commit_id:'old',submitted_at:'2026-01-01'},{user:{login:'other'},state:'APPROVED',commit_id:'new',submitted_at:'2026-01-03'},{user:{login:'me'},state:'COMMENTED',commit_id:'new',submitted_at:'2026-01-02'},{user:{login:'me'},state:'PENDING',submitted_at:null}];const result=summarize(pr,reviews,'me');assert.equal(result.review.state,'COMMENTED');assert.equal(result.newCommits,false);assert.equal(summarize({...pr,head:{sha:'later'}},reviews,'me').newCommits,true);});
test('distinguishes no review and an unavailable reviewed commit',()=>{assert.equal(summarize(pr,[],'me').review,null);assert.equal(summarize(pr,[{user:{login:'me'},state:'DISMISSED',commit_id:null,submitted_at:'2026-01-01'}],'me').newCommits,null);});
