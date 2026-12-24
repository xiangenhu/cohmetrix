'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('the shared panel mounts while legacy AI billing is disabled and persists through authenticated v2 routes',async()=>{
 const source=fs.readFileSync('public/js/personal-ai.js','utf8').replace('export async function mount','async function mount'),module={exports:{}};vm.runInNewContext(source+';module.exports=mount;',{module,URL});
 let options,setup;const calls=[],host={};const sdk={mountAccountLauncher:(element,value)=>{assert.equal(element,host);options=value;return {open(){},destroy(){}};},openGenAISetup:async value=>{setup=value;}};
 const fetcher=async(path,init)=>{calls.push({path,...init});return {ok:true,json:async()=>path.endsWith('/config')?{origin:'https://oauth.skoonline.org',configured:true,personalAIEnabled:false}:path.endsWith('/connect')?{handoff:{ticket:'synthetic'}}:{configured:true}};};
 await module.exports({load:async()=>sdk,fetcher,doc:{getElementById:()=>host,querySelector:()=>({href:'https://oauth.skoonline.org/sdk/studio.css'})},auth:{getHeaders:()=>({Authorization:'Bearer synthetic'})},loc:{assign:()=>assert.fail('must use secure handoff')}});
 assert.equal(options.launcher,false);assert.deepEqual(Array.from(options.genai.capabilities),['text']);await options.account.load();await options.smtp.load();await options.genai.saveCapacities({revision:1});await options.genai.connect({capability:'text'});
 assert.ok(calls.every(call=>call.credentials==='same-origin'&&call.headers.Authorization==='Bearer synthetic'));assert.equal(calls.find(call=>call.path.endsWith('/capacities')).method,'PUT');assert.equal(setup.gatewayOrigin,'https://oauth.skoonline.org');
});
test('central model execution remains in the audit trail without a second native spending charge',()=>{
 const source=fs.readFileSync('src/server.js','utf8'),start=source.indexOf('llmService.setAuditCallback((entry) => {'),end=source.indexOf('\n});',start);let callback,audited=0,charged=0;
 vm.runInNewContext(source.slice(start,end+4),{llmService:{setAuditCallback:fn=>{callback=fn;},getPricing:()=>({promptPer1M:1000000,completionPer1M:1000000})},storage:{saveAuditEntry:()=>{audited++;},recordUserSpending:()=>{charged++;return Promise.resolve();}},config:{quota:{costMultiplier:1}},console});
 callback({billing:'studio',userId:'owner',tokens:{prompt:2,completion:3}});assert.equal(audited,1);assert.equal(charged,0);
 callback({billing:'app',userId:'owner',tokens:{prompt:2,completion:3}});assert.equal(audited,2);assert.equal(charged,1);
});
test('the native LLM dispatcher consumes central results before either legacy provider path',async()=>{
 let fail=false;const module={exports:{}},local={owner:'owner',session:'synthetic-session'},events=[];
 vm.runInNewContext(fs.readFileSync('src/services/llm.js','utf8'),{module,exports:module.exports,Map,Date,console,fetch:()=>assert.fail('must not use an app provider key'),require:name=>{
  if(name==='../config')return {llm:{provider:'openai'}};if(name==='./aiContext')return {getStore:()=>local};if(name==='node:crypto')return require(name);if(name==='../utils/language')return require('../src/utils/language');
  if(name==='./personalAI')return {enabled:()=>false,generate:()=>assert.fail('must not use the legacy direct provider')};
  if(name==='./studioService')return {context:{getStore:()=>({actor:{owner:'owner'}})},hasPersonal:()=>true,complete:async()=>{if(fail)throw Error('central unavailable');return {content:'central answer',usage:{input:2,output:3}};}};throw Error(name);
 }});module.exports.setAuditCallback(value=>events.push(value));let chunk;
 assert.equal(await module.exports.complete('synthetic',{onChunk:value=>{chunk=value;}}),'central answer');assert.equal(chunk,'central answer');assert.equal(events[0].billing,'studio');assert.equal(module.exports.getPricing().billing,'studio-selection');
 fail=true;await assert.rejects(module.exports.complete('synthetic'),/central unavailable/);
});
