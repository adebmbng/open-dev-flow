'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {keySequence,ctrlChar,installMobileKeyBar,installTouchScroll,trackVisualViewport}=require('../public/terminal-mobile');

function setup(opts={}){
 const dom=new JSDOM('<div id="panel"><div id="term"></div></div>',{url:'http://127.0.0.1/'});
 const doc=dom.window.document;
 global.localStorage=dom.window.localStorage;
 const textarea=doc.createElement('textarea');doc.body.appendChild(textarea);
 let focused=0;
 const terminal={options:{fontSize:12},modes:{applicationCursorKeysMode:!!opts.appCursor},textarea,focus(){focused++}};
 const sent=[],fonts=[];
 const bar=installMobileKeyBar({terminal,container:doc.getElementById('panel'),send:d=>sent.push(d),onFontChange:s=>fonts.push(s)});
 const click=id=>doc.querySelector(`[data-key="${id}"]`).dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));
 return {dom,doc,terminal,sent,fonts,bar,click,focused:()=>focused};
}

test('key sequences cover agent controls and respect application cursor mode',()=>{
 assert.equal(keySequence('esc',false),'\x1b');
 assert.equal(keySequence('backtab',false),'\x1b[Z');
 assert.equal(keySequence('shift-enter',false),'\x1b[13;2u');
 assert.equal(keySequence('up',false),'\x1b[A');
 assert.equal(keySequence('up',true),'\x1bOA');
 assert.equal(keySequence('left',true),'\x1bOD');
});

test('ctrlChar maps letters and punctuation to control codes',()=>{
 assert.equal(ctrlChar('c'),'\x03');assert.equal(ctrlChar('C'),'\x03');
 assert.equal(ctrlChar('['),'\x1b');assert.equal(ctrlChar(' '),'\x00');
 assert.equal(ctrlChar('1'),'1');assert.equal(ctrlChar('ab'),'ab');
});

test('key bar buttons send sequences to the session',()=>{
 const {sent,click}=setup({appCursor:true});
 click('esc');click('down');click('ctrl-c');click('enter');
 assert.deepEqual(sent,['\x1b','\x1bOB','\x03','\r']);
});

test('Ctrl toggle applies to the next typed key only',()=>{
 const {bar,click,doc}=setup();
 click('ctrl');
 assert.equal(doc.querySelector('[data-key="ctrl"]').getAttribute('aria-pressed'),'true');
 assert.equal(bar.transform('d'),'\x04');
 assert.equal(bar.transform('d'),'d');
 assert.equal(doc.querySelector('[data-key="ctrl"]').getAttribute('aria-pressed'),'false');
});

test('font buttons change and remember terminal font size within limits',()=>{
 const {terminal,fonts,click}=setup();
 click('font-up');click('font-up');click('font-down');
 assert.equal(terminal.options.fontSize,13);assert.deepEqual(fonts,[13,14,13]);
 assert.equal(localStorage.getItem('open-dev-flow-terminal-font'),'13');
 for(let i=0;i<30;i++)click('font-down');
 assert.equal(terminal.options.fontSize,9);
});

test('key presses keep the soft keyboard open when the terminal had focus',()=>{
 const {dom,doc,terminal,click,focused}=setup();
 terminal.textarea.focus();
 doc.querySelector('[data-key="tab"]').dispatchEvent(new dom.window.Event('pointerdown',{bubbles:true}));
 click('tab');
 assert.equal(focused(),1);
 click('tab');
 assert.equal(focused(),1);
});

function touchSetup(bufferType){
 const dom=new JSDOM('<div id="term"></div>');
 const {window}=dom,el=window.document.getElementById('term');
 Object.defineProperty(el,'clientHeight',{value:240});
 global.WheelEvent=window.WheelEvent||class extends window.Event{constructor(t,o){super(t,o);Object.assign(this,o)}};
 const scrolled=[],wheels=[];
 const inner=window.document.createElement('div');el.appendChild(inner);
 inner.addEventListener('wheel',e=>wheels.push(e.deltaY));
 const terminal={rows:24,element:inner,buffer:{active:{type:bufferType}},scrollLines(n){scrolled.push(n)}};
 installTouchScroll(terminal,el);
 const touch=(type,y,x=50)=>{const e=new window.Event(type,{bubbles:true,cancelable:true});e.touches=type==='touchend'?[]:[{clientX:x,clientY:y}];el.dispatchEvent(e);return e};
 return {touch,scrolled,wheels};
}

test('swipes scroll the local scrollback in the normal buffer',()=>{
 const {touch,scrolled}=touchSetup('normal');
 touch('touchstart',200);
 const move=touch('touchmove',230);
 assert.equal(move.defaultPrevented,true);
 assert.deepEqual(scrolled,[-3]);
 touch('touchmove',170);
 assert.deepEqual(scrolled,[-3,6]);
});

test('swipes become wheel events for full-screen agent UIs',()=>{
 const {touch,scrolled,wheels}=touchSetup('alternate');
 touch('touchstart',200);touch('touchmove',180);
 assert.deepEqual(scrolled,[]);assert.deepEqual(wheels,[1,1]);
});

test('small or horizontal moves do not scroll',()=>{
 const {touch,scrolled}=touchSetup('normal');
 touch('touchstart',200,50);touch('touchmove',204,50);
 touch('touchmove',190,120);touch('touchmove',150,120);
 assert.deepEqual(scrolled,[]);
});

test('visual viewport size is published as CSS variables',()=>{
 const {window}=new JSDOM('');
 const listeners={};
 Object.defineProperty(window,'visualViewport',{value:{height:400,offsetTop:12,addEventListener(t,f){listeners[t]=f}}});
 let calls=0;
 trackVisualViewport(window,()=>calls++);
 assert.equal(window.document.documentElement.style.getPropertyValue('--vv-height'),'400px');
 window.visualViewport.height=300;listeners.resize();
 assert.equal(window.document.documentElement.style.getPropertyValue('--vv-height'),'300px');
 assert.equal(window.document.documentElement.style.getPropertyValue('--vv-top'),'12px');
 assert.equal(calls,2);
});
