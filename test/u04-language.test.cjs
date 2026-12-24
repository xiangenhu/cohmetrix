const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const {JSDOM}=require(process.env.JSDOM_MODULE||'jsdom');
const codes=['en','zh','zh-tw','ja','ko','vi','th','hi','ar','es','fr','de','it','pt','ru'];
const read=p=>fs.readFileSync(p,'utf8'),tick=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(handler){
 const dom=new JSDOM('<h1 data-i18n="heading">Cohesion Analysis</h1><span data-i18n="generic">Uncached label</span><p data-i18n="generic">Uncached label</p><label data-i18n="rich">Keep <a href="#scientific">this link</a></label><input value="Original scientific draft">',{url:'https://fixture.test/?lang=zh-Hant&x=1',runScripts:'outside-only'});
 const w=dom.window;w.TextEncoder=TextEncoder;Object.defineProperty(w.crypto,'subtle',{value:crypto.webcrypto.subtle});w.fetch=handler;
 for(const f of ['i18n-config','i18n-utils','i18n-engine','i18n-help-bridge'])w.eval(read('public/js/'+f+'.js'));
 return {dom,w,I:w.I18nConfig,E:w.I18nEngine};
}
const json=d=>({ok:true,json:async()=>d});
test('native locale and two scripts, actual chrome, duplicate labels, input and rich nodes',async()=>{
 let called=[];
 const {dom,w,I,E}=fixture(async (url,opts)=>{
  if(url.includes('/load'))return json({translations:{}});
  const b=JSON.parse(opts.body);called.push(b);
  return json({hash:b.hash,translation:b.lang+' '+b.text});
 });
 try{
  assert.deepEqual(Array.from(I.options(),o=>o.value),codes);assert.equal(I.detectLanguage(),'zh-tw');
  await E.init(I.detectLanguage());await tick(80);
  assert.equal(w.document.documentElement.lang,'zh-TW');assert.equal(w.document.querySelector('h1').textContent,'銜接分析');
  assert.equal(w.document.querySelector('span').textContent,'zh-tw Uncached label');assert.equal(w.document.querySelector('p').textContent,'zh-tw Uncached label');assert.equal(called.filter(b=>b.text==='Uncached label').length,1);
  await E.switchLanguage('zh-Hans');await tick(80);assert.equal(w.document.querySelector('h1').textContent,'衔接分析');assert.equal(w.document.documentElement.lang,'zh-CN');
  await E.switchLanguage('ar');assert.equal(w.document.documentElement.dir,'rtl');
  await E.switchLanguage('en');assert.equal(w.document.documentElement.dir,'ltr');assert.equal(w.document.querySelector('input').value,'Original scientific draft');assert.equal(w.document.querySelector('a').getAttribute('href'),'#scientific');assert.equal(w.document.querySelector('h1').textContent,'Cohesion Analysis');
 }finally{dom.window.close();}
});
test('in-flight old language cannot paint new locale; credit refusal pauses automatic translation and attributes',async()=>{
 const jobs=[];
 const {dom,w,E}=fixture((url,opts)=>url.includes('/load')?Promise.resolve(json({translations:{}})):url.includes('/batch-save')?Promise.resolve(json({saved:1})):new Promise(resolve=>jobs.push({body:JSON.parse(opts.body),resolve})));
 try{
  await E.init('zh');await tick(40);assert.equal(jobs.length,1);const first=jobs[0];
  await E.switchLanguage('zh-TW');first.resolve(json({hash:first.body.hash,translation:'旧结果'}));await tick(40);assert.equal(jobs.length,2);assert.equal(jobs[1].body.lang,'zh-tw');assert.equal(w.document.querySelector('h1').textContent,'銜接分析');assert.notEqual(w.document.querySelector('span').textContent,'旧结果');
  jobs[1].resolve({ok:false,status:402});await tick(30);await E.switchLanguage('ja');await E.requestTranslation('New label','unknown','ja');await tick(30);assert.equal(jobs.length,2);assert.equal(w.document.querySelector('span').textContent,'Uncached label');
 }finally{dom.window.close();}
});
test('server enforces the exact list, canonical content hash, generated-only batch writes and credit refusal',async()=>{
 const express=require('express'),called=[];let refuse=false;
 const language=require('../src/utils/language');
 const mocks={'express':express,'crypto':crypto,'node:async_hooks':require('node:async_hooks'),'@google-cloud/storage':{Storage:class{}},'../config':{gcs:{}},'../utils/language':language,'../services/llm':{complete:async(prompt,opts)=>{called.push(opts.language);if(refuse)throw Object.assign(Error('Credit exhausted'),{status:402});return 'Verified '+opts.language;}}};
 const module={exports:{}};vm.runInNewContext(read('src/routes/i18n.js'),{require:k=>mocks[k],module,console,process:{env:{}}});
 const app=express();app.use(express.json());app.use('/api/i18n',module.exports);const server=app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/i18n';
 const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  const l=await(await fetch(base+'/languages')).json();assert.deepEqual(['en',...l.languages.map(x=>x.code)],codes);
  assert.equal((await fetch(base+'/load?lang=../secret')).status,400);
  const translated=await(await post('/translate',{text:'Uncached label',lang:'zh-Hant',hash:'legacy_marker'})).json();assert.equal(translated.hash,crypto.createHash('sha256').update('Uncached label').digest('hex').slice(0,16));assert.equal(called[0],'zh-tw');
  assert.equal((await post('/batch-save',{lang:'zh-tw',entries:{[translated.hash]:'Forged'}})).status,400);
  assert.equal((await post('/batch-save',{lang:'zh-tw',entries:{[translated.hash]:translated.translation}})).status,200);
  assert.equal((await(await fetch(base+'/load?lang=zh-TW')).json()).translations[translated.hash],translated.translation);
  refuse=true;assert.equal((await post('/translate',{lang:'ja',text:'Other label'})).status,402);
 }finally{await new Promise(r=>server.close(r));}
});
