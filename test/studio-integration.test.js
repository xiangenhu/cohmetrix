'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createStudio}=require('../src/services/studioCore'),{fromEnvironment}=require('../src/services/studioAI');
async function fixture(t,{identity={},guestFailure=false,configChange={},identityStartPath='/genai/auth/email',identityStartUrl=null}={}){
 const files=new Map(),calls=[],jar=new Map();let revoked=false,impersonated=false;
 const config={...fromEnvironment({PROXY_CLIENT_ID:'aiwizard-test',PROXY_CLIENT_SECRET:'synthetic-secret',GENAI_TOKEN_ENCRYPTION_KEY:'12'.repeat(32)}),...configChange};
 const bucket={file(name,options={}){return {name,async getMetadata(){const item=files.get(name);if(!item)throw Object.assign(Error('missing'),{code:404});return [{generation:String(item.generation)}];},async download(){const item=files.get(name);if(!item)throw Object.assign(Error('missing'),{code:404});const gen=options.generation?Number(options.generation):item.generation;return [Buffer.from(item.versions.get(gen))];},async save(body,settings){const old=files.get(name),generation=old?.generation||0;if(settings.preconditionOpts.ifGenerationMatch!==generation)throw Object.assign(Error('race'),{code:412});const next={generation:generation+1,versions:new Map(old?.versions||[])};next.versions.set(next.generation,body);files.set(name,next);}};}};
 let document={schemaVersion:'2.0.0',revision:1,scope:{kind:'application',appId:config.clientId},connections:[{id:'text1',capability:'text',source:'hosted',label:'Chat 1',provider:'synthetic',model:'mock1'},{id:'text2',capability:'text',source:'personal',label:'Chat 2',provider:'synthetic',model:'mock2'},{id:'speech1',capability:'speech',source:'hosted',label:'Voice',provider:'synthetic',model:'mock-voice'}],capacities:{text:{connectionIds:['text1'],defaultConnectionId:'text1',fallbackConnectionIds:[],fallbackMode:'manual'},speech:{connectionIds:[],defaultConnectionId:'',fallbackConnectionIds:[],fallbackMode:'manual'}}};
 const fetchImpl=async(url,init)=>{
  calls.push({url,...init});let result;
  if(url.endsWith('/services/oauth/start'))result={url:identityStartUrl||config.origin+identityStartPath+'?client_ticket=synthetic'};
  else if(url.endsWith('/services/oauth/token'))result={user:{provider:'email',email:'owner@example.org',emailVerified:true,sub:'central-subject',name:'Owner',role:'admin',...identity},sso_receipt:'synthetic-receipt',sso_expires_in:3600,studio_session:'s'.repeat(43),studio_expires_in:3600};
  else if(url.endsWith('/services/oauth/introspect'))result={active:true,iss:config.origin,aud:config.clientId,sub:'central-subject',exp:Date.now()/1000+3600};
  else if(url.endsWith('/services/oauth/revoke'))result={ok:true};
  else if(url.endsWith('/services/sso/start'))result={ticket:'synthetic-handoff'};
  else if(url.endsWith('/oauth/token'))result={access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600};
  else if(url.endsWith('/v2/capacities')){if(init.method==='PUT')document={...JSON.parse(init.body),revision:document.revision+1};result=document;}
  else if(url.endsWith('/v1/chat/completions')){const operation=JSON.parse(init.body);assert.match(operation.requestId,/^\d{4}-\d{2}_[a-zA-Z0-9_-]{16,80}$/);assert([...files].some(([name,item])=>name.includes('/operations/')&&JSON.parse(item.versions.get(item.generation)).operations.some(o=>o.requestId===operation.requestId&&o.state==='pending')),'durable request ID must precede central dispatch');result={content:'selected response',state:'completed'};}
  else if(url.endsWith('/services/guest/status'))result={available:true,capabilities:{text:{available:true}},allowance:{limit:200000,used:0,remaining:200000,resets:false}};
  else if(url.endsWith('/services/guest/execute')){if(guestFailure)return {ok:false,status:503,json:async()=>({})};result={content:'guest response',...(JSON.parse(init.body).capability==='speech'?{output:{audio:Buffer.from('synthetic audio').toString('base64'),format:'mp3'}}:{}),allowance:{limit:200000,used:10,remaining:199990,resets:false}};}
  else if(url.endsWith('/services/smtp/send'))result={success:true};
  else throw Error('Unexpected service request. No provider operation allowed outside mocks.');
  return {ok:true,json:async()=>structuredClone(result)};
 };
 const storage={bucket,_readVersioned:async key=>{try{const [metadata]=await bucket.file(key).getMetadata();const [body]=await bucket.file(key,{generation:metadata.generation}).download();return {data:JSON.parse(body.toString()),generation:Number(metadata.generation)};}catch(error){if(error.code===404)return {data:null,generation:0};throw error;}}};
 const authService={verifyToken:async token=>revoked||!['owner-token','other-token'].includes(token)?null:{user:{email:token==='owner-token'?'owner@example.org':'other@example.org',name:'Native account'}}};
 const studio=createStudio({storage,authService,config,fetchImpl});const app=express();app.use(express.json());app.use('/api/studio',studio.router);app.use(studio.middleware);app.post('/api/personal-mode',(req,res)=>res.json({mode:studio.hasPersonal()}));app.delete('/api/auth/mock-logout',async(req,res,next)=>{try{await studio.endSetup(req,res);res.json({ok:true});}catch(error){next(error);}});
 app.post('/api/mock-completion',async(req,res,next)=>{try{res.json({answer:await studio.complete({systemPrompt:'synthetic system',userPrompt:'synthetic prompt',maxTokens:300})});}catch(error){next(error);}});
 app.use((error,req,res,next)=>res.status(error.status||503).json({error:'unavailable'}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>server.close(resolve)));const base='http://127.0.0.1:'+server.address().port;
 async function call(route,{method='GET',body,origin=config.appUrl,extra={},token='owner-token'}={}){
  const response=await fetch(base+route,{method,redirect:'manual',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(jar.size?{Cookie:[...jar].map(([name,value])=>name+'='+value).join('; ')}:{}),...(origin?{Origin:origin}:{}),...(body?{'Content-Type':'application/json'}:{}),...extra},...(body?{body:JSON.stringify(body)}:{})});
  for(const value of response.headers.getSetCookie()){const [item]=value.split(';'),i=item.indexOf('='),name=item.slice(0,i),token=item.slice(i+1);if(!token)jar.delete(name);else jar.set(name,token);assert.match(value,/HttpOnly/);assert.match(value,/Secure/);}
  let value;try{value=await response.json();}catch{}
  return {response,value};
 }
 async function login(){await call('/api/studio/ai/connect',{method:'POST',body:{capability:'text'}});const state=jar.get('__Host-ncm-studio-proof');return call('/api/studio/oauth/callback?state='+state+'&code=synthetic-code',{origin:null});}
 return {call,login,calls,jar,files,studio,config,revoke:()=>{revoked=true;},impersonate:()=>{impersonated=true;}};
}
test('shared Chat setup works independently of the global legacy billing flag and is isolated per account',async t=>{
 const previous=process.env.GENAI_ENABLED;process.env.GENAI_ENABLED='false';t.after(()=>{if(previous===undefined)delete process.env.GENAI_ENABLED;else process.env.GENAI_ENABLED=previous;});
 const f=await fixture(t);assert.equal((await f.call('/api/personal-mode',{method:'POST',body:{}})).value.mode,false);assert.equal((await f.login()).response.headers.get('location'),'/app.html?profile_ai=identity');
 const link=await f.call('/api/studio/ai/connect',{method:'POST',body:{capability:'text'}});assert.equal(link.value.handoff.ticket,'synthetic-handoff');const handoff=JSON.parse(f.calls.find(call=>call.url.endsWith('/services/sso/start')).body);assert.deepEqual(handoff.intended_uses,['text']);assert.equal(handoff.expected_email,'owner@example.org');
 const state=f.jar.get('__Host-ncm-ai-proof');await f.call('/api/studio/ai/callback?state='+state+'&code=synthetic',{origin:null});const settings=(await f.call('/api/studio/ai/settings')).value;assert.equal(settings.linked,true);
 const next=structuredClone(settings.capacityConfiguration);next.capacities.text={connectionIds:['text2'],defaultConnectionId:'text2',fallbackConnectionIds:[],fallbackMode:'manual'};const saved=(await f.call('/api/studio/ai/capacities',{method:'PUT',body:next})).value;assert.equal(saved.defaults.text,'text2');assert.deepEqual(saved.capacityConfiguration.capacities.speech,settings.capacityConfiguration.capacities.speech);
 assert.equal((await f.call('/api/studio/ai/settings')).value.defaults.text,'text2');assert.equal((await f.call('/api/mock-completion',{method:'POST',body:{}})).value.answer.content,'selected response');assert.equal(JSON.parse(f.calls.findLast(call=>call.url.endsWith('/v1/chat/completions')).body).connection,'text2');
 assert.equal((await f.call('/api/personal-mode',{method:'POST',body:{}})).value.mode,true);assert.equal((await f.call('/api/personal-mode',{method:'POST',body:{},token:'other-token'})).value.mode,false);assert.equal((await f.call('/api/studio/ai/settings',{token:'other-token'})).value.linked,false);assert.equal(process.env.GENAI_ENABLED,'false');
 await f.call('/api/studio/ai/disconnect',{method:'POST',body:{}});assert.equal((await f.call('/api/personal-mode',{method:'POST',body:{}})).value.mode,false);
});
test('logout invalidates the browser-bound setup even if a legacy bearer would remain valid',async t=>{
 const f=await fixture(t);await f.login();await f.call('/api/studio/ai/connect',{method:'POST',body:{}});const state=f.jar.get('__Host-ncm-ai-proof'),count=f.calls.filter(call=>call.url.endsWith('/oauth/token')).length;
 assert.equal((await f.call('/api/auth/mock-logout',{method:'DELETE'})).value.ok,true);assert.equal(f.jar.has('__Host-ncm-studio'),false);await f.call('/api/studio/ai/callback?state='+state+'&code=synthetic',{origin:null});assert.equal(f.calls.filter(call=>call.url.endsWith('/oauth/token')).length,count);
});
test('anonymous Chat uses the central app/browser allowance and never a local provider',async t=>{
 const f=await fixture(t);const status=(await f.call('/api/studio/guest/status',{token:null})).value;assert.equal(status.allowance.limit,200000);assert.equal(status.allowance.resets,false);assert.equal((await f.call('/api/mock-completion',{method:'POST',body:{},token:null})).value.answer.content,'guest response');assert.equal(f.calls.filter(call=>call.url.endsWith('/v1/chat/completions')).length,0);assert.equal((await f.call('/api/studio/guest/status?capability=speech',{token:null})).response.status,400);
});
test('central failure and invalid native credentials cannot use another funding path',async t=>{
 const f=await fixture(t,{guestFailure:true});assert.equal((await f.call('/api/mock-completion',{method:'POST',body:{},token:null})).response.status,503);const count=f.calls.length;assert.equal((await f.call('/api/mock-completion',{method:'POST',body:{},token:'invalid'})).response.status,401);assert.equal(f.calls.length,count);
});
test('SMTP status and explicit self-check remain server-owned and same-account',async t=>{
 const f=await fixture(t);assert.equal((await f.call('/api/studio/smtp',{token:null})).response.status,401);assert.equal((await f.call('/api/studio/smtp')).value.deliveryVerified,false);assert.equal((await f.call('/api/studio/smtp/self-test',{method:'POST',body:{confirm:false}})).response.status,400);assert.equal((await f.call('/api/studio/smtp/self-test',{method:'POST',body:{confirm:true,requestId:'synthetic',to:'other@example.org'}})).value.success,true);assert.equal(JSON.parse(f.calls.find(call=>call.url.endsWith('/services/smtp/send')).body).to,'owner@example.org');
});

test('same-account identity renewal accepts the exact canonical authenticated continuation and rejects unrelated origins/paths',async t=>{
 const f=await fixture(t,{identityStartPath:'/genai/services/oauth/authorize'});const connected=await f.call('/api/studio/ai/connect',{method:'POST',body:{capability:'text'}});assert.equal(connected.response.status,200);assert.equal(new URL(connected.value.loginUrl).pathname,'/genai/services/oauth/authorize');
 for(const identityStartUrl of ['https://oauth.skoonline.org/user/me','https://unrelated.example/genai/services/oauth/authorize','https://userinfo@oauth.skoonline.org/genai/services/oauth/authorize']){const bad=await fixture(t,{identityStartUrl});assert.equal((await bad.call('/api/studio/ai/connect',{method:'POST',body:{capability:'text'}})).response.status,502);}
});

test('renewal uses ordinary silent SSO while expected native email stays server-bound and wrong identities cannot bind',async t=>{
 const f=await fixture(t);await f.call('/api/studio/ai/connect',{method:'POST',body:{capability:'text'}});const body=JSON.parse(f.calls.find(c=>c.url.endsWith('/services/oauth/start')).body);assert.equal(body.prompt,'none');assert.equal(body.login_method,'email');assert.equal(body.expected_email,undefined);
 for(const identity of [{email:'other@example.org'},{provider:'google'},{emailVerified:false}]){const bad=await fixture(t,{identity});assert.match((await bad.login()).response.headers.get('location'),/failed$/);assert.equal([...bad.files.keys()].some(k=>k.includes('/owners/')),false);assert.equal(bad.calls.filter(c=>c.url.endsWith('/services/oauth/introspect')).length,0);}
});
