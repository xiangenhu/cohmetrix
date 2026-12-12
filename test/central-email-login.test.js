'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){
 const records=new Map(),calls=[];let identity={provider:'email',sub:'immutable-subject',email:'owner@example.org',emailVerified:true};
 const store={put:async(o,k,v)=>records.set(o+':'+k,v),consume:async(o,k)=>{const key=o+':'+k,v=records.get(key);records.delete(key);return v}};
 const ai={settings:()=>({origin:'https://oauth.skoonline.org',callback:'https://neocohmetrix.skoonline.org/api/ai/callback',clientId:'neocohmetrix',clientSecret:'synthetic'}),client:()=>({request:async(path,options)=>{calls.push({path,...options});return path.endsWith('/start')?{url:'https://oauth.skoonline.org/genai/services/oauth/authorize?ticket=synthetic'}:{user:identity,sso_receipt:'private-receipt',sso_expires_in:300}}})};
 const context={require:name=>name==='./personalAI'?ai:name==='./aiStore'?{getStore:()=>store}:require(name),module:{exports:{}},process,Buffer,URL};vm.runInNewContext(fs.readFileSync(require.resolve('../src/services/skoLogin'),'utf8'),context);return{api:context.module.exports,records,calls,setIdentity:v=>identity=v};
}
const response=()=>({cookies:{},cookie(k,v){this.cookies[k]=v},clearCookie(){},redirect(v){this.location=v;return this},set(){return this},status(v){this.code=v;return this},send(v){this.body=v;return this}});
test('central email login seals requested method into the one-use PKCE flow and retains exact verified subject',async()=>{
 const f=fixture(),res=response();await f.api.start({query:{method:'email'}},res);
 assert.equal(f.calls[0].body.login_method,'email');assert.equal(f.calls[0].body.code_challenge_method,'S256');
 const state=res.cookies.ncm_login_state,finish=response();await f.api.finish({query:{state,code:'synthetic'},headers:{cookie:'ncm_login_state='+state}},finish);
 assert.match(finish.location,/^\/app.html#auth_token=ncm_/);const record=[...f.records].find(([k])=>k.startsWith('sessions:'))[1];
 assert.equal(record.user.user.sub,'immutable-subject');assert.equal(record.user.user.provider,'email');assert.equal(record.receipt,'private-receipt');
 const repeated=response();await f.api.finish({query:{state,code:'synthetic'},headers:{cookie:'ncm_login_state='+state}},repeated);assert.equal(repeated.code,403);
});
test('Google compatibility stays method-bound; wrong-provider and unverified callbacks create no native session',async()=>{
 for(const identity of [{provider:'google',sub:'s',email:'owner@example.org',emailVerified:true},{provider:'email',sub:'s',email:'owner@example.org',emailVerified:false}]){
  const f=fixture(),r=response();await f.api.start({query:{method:'email'}},r);f.setIdentity(identity);
  await assert.rejects(f.api.finish({query:{state:r.cookies.ncm_login_state,code:'c'},headers:{cookie:'ncm_login_state='+r.cookies.ncm_login_state}},response()),/Verified/);assert.equal([...f.records.keys()].some(k=>k.startsWith('sessions:')),false);
 }
 const f=fixture();await f.api.start({query:{}},response());assert.equal(f.calls[0].body.login_method,'google');await assert.rejects(f.api.start({query:{method:'anything'}},response()),/Unsupported/);assert.equal(f.calls.length,1);
});
test('configured browser email action redirects before submitting a password to the native legacy lane',async()=>{
 const calls=[],navigated=[];const context={sessionStorage:{getItem(){},removeItem(){},setItem(){}},window:{location:{assign:v=>navigated.push(v)}},fetch:async(path,options)=>{calls.push({path,options});return{ok:true,json:async()=>({centralEmailEnabled:true})}},console};vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/auth.js'),'utf8')+'\nglobalThis.api=Auth',context);
 context.api.emailLogin('synthetic@example.org','never-sent');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(navigated,['/api/auth/login?method=email']);assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/auth/config');assert.equal(calls[0].options.body,undefined);
});
